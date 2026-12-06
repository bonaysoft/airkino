// Pages that merge the library with the requests and the subscriptions: a list of songs with the playlist it syncs, whether each song can be fetched
// and the member's request for it; a music page's library state with its request and follow; and
// an author's held books with the follow and the open book requests. The library knows none of
// the modules after it, so the merge is here.

import type { MusicLibraryLinks, SongRecord } from '@server/modules/library'
import type { RequestRecord } from '@server/modules/requests'
import { requestStage } from '@server/modules/requests'
import {
  deleteSongList,
  type ListSource,
  likedSongsListId,
  listSongLists,
  readMusicLibraryState,
  readSongList,
  type SongFetchState,
  songListSummary,
  songListTrack,
} from '@server/modules/shelf'
import {
  getSubscription,
  listSyncedPlaylists,
  type SyncedPlaylist,
  syncedPlaylistOfList,
} from '@server/modules/subscriptions'
import { parseMusicBrainzArtistKey } from '@shared/media-key'
import type { LibraryBook } from '@shared/types/library'
import type { MusicTrackRequest } from '@shared/types/requests'
import type { MusicCollectionSummary } from '@shared/types/shelf'
import type { MusicCollectionDetails } from '@shared/types/views'
import type { Deps } from './deps'

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())

// ─── Lists of songs ─────────────────────────────────────────────────────────

/** The member's lists of songs: their liked songs once they liked one, and the playlists they sync. */
export async function listMusicCollections(deps: Deps, userId: string): Promise<MusicCollectionSummary[]> {
  const [lists, playlists, likedId] = await Promise.all([
    listSongLists(deps, userId),
    listSyncedPlaylists(deps, userId),
    likedSongsListId(userId),
  ])
  const byList = new Map(
    playlists.flatMap((playlist) => (playlist.subscription.listId ? [[playlist.subscription.listId, playlist]] : [])),
  )
  return lists.flatMap((list) => {
    const playlist = byList.get(list.id) ?? null
    if (!playlist && list.id !== likedId) return []
    return [songListSummary(list, list.songCount, sourceOf(playlist))]
  })
}

/** A list of songs with each song, whether it can be fetched, and the member's request for it. */
export async function getMusicCollection(
  deps: Deps,
  userId: string,
  listId: string,
): Promise<MusicCollectionDetails | null> {
  const read = await readSongList(deps, userId, listId)
  if (!read) return null
  const likedId = await likedSongsListId(userId)
  const playlist = await syncedPlaylistOfList(deps, userId, listId)
  if (!playlist && listId !== likedId) return null
  const { list, entries } = read
  const [fetchStates, requests] = await Promise.all([
    fetchStatesOf(
      deps,
      entries.map((entry) => entry.song),
    ),
    requestsByKey(
      deps,
      userId,
      entries.flatMap((entry) => (entry.song.musicbrainz.recordingKey ? [entry.song.musicbrainz.recordingKey] : [])),
    ),
  ])
  const requesting = playlist?.subscription.action === 'request'
  return {
    ...songListSummary(list, entries.length, sourceOf(playlist)),
    automaticRequests: {
      enabled: requesting,
      checkedAt: requesting ? iso(playlist.subscription.checkedAt) : null,
    },
    tracks: entries.map((entry, position) => {
      const recordingKey = entry.song.musicbrainz.recordingKey
      const request = recordingKey ? (requests.get(recordingKey) ?? null) : null
      return songListTrack(entry, position, fetchStates.get(entry.song.id), request)
    }),
  }
}

/** The member's liked songs, as a list of songs. */
export async function getFavoriteSongs(deps: Deps, userId: string): Promise<MusicCollectionDetails | null> {
  return getMusicCollection(deps, userId, await likedSongsListId(userId))
}

/** Stops syncing a playlist into the member's music; their liked songs are emptied. */
export async function removeMusicCollection(deps: Deps, userId: string, id: string): Promise<boolean> {
  const list = await deps.songListsRepo.get(userId, id)
  if (!list) return false
  // A synced playlist's subscription goes with its list: it stops syncing and requesting.
  const playlist = await deps.subscriptionsRepo.findByList(id)
  if (playlist) await deps.subscriptionsRepo.remove(playlist.id)
  return deleteSongList(deps, userId, id)
}

function sourceOf(playlist: SyncedPlaylist | null): ListSource | null {
  if (!playlist) return null
  return {
    provider: playlist.provider,
    externalId: playlist.externalId,
    title: playlist.title,
    description: playlist.description,
    coverUrl: playlist.coverUrl,
    ownerName: playlist.ownerName,
    remoteUpdatedAt: playlist.remoteUpdatedAt,
    syncedAt: playlist.subscription.checkedAt,
  }
}

/** Whether each service's song can be fetched, as the music source of its service answered. */
async function fetchStatesOf(deps: Deps, songs: SongRecord[]): Promise<Map<string, SongFetchState>> {
  const found = new Map<string, SongFetchState>()
  const byProvider = new Map<string, SongRecord[]>()
  for (const song of songs) byProvider.set(song.provider, [...(byProvider.get(song.provider) ?? []), song])
  for (const [provider, group] of byProvider) {
    if (provider === 'musicbrainz') continue
    const source = await deps.musicSourcesRepo.findByPlatform(provider)
    if (!source) continue
    const answers = await deps.songAvailabilityRepo.forItems(
      source.id,
      group.map((song) => song.id),
    )
    for (const [itemId, answer] of answers) found.set(itemId, answer)
  }
  return found
}

/** The member's live requests for these songs, by recording key. */
export async function requestsByKey(
  deps: Deps,
  userId: string,
  recordingKeys: string[],
): Promise<Map<string, MusicTrackRequest>> {
  if (recordingKeys.length === 0) return new Map()
  const found = new Map<string, MusicTrackRequest>()
  for (const request of await deps.requestsRepo.listForRequester(userId, recordingKeys)) {
    // Newest first: the first one seen is the latest.
    if (!found.has(request.mediaKey)) found.set(request.mediaKey, { id: request.id, stage: requestStage(request) })
  }
  return found
}

// ─── A music page ───────────────────────────────────────────────────────────

/**
 * What a music page shows of the member's: the library's state of the work, the request for an
 * album or a song (ADR 0022), and on an artist page the follow and the open album requests.
 */
export async function readMusicPageState(
  deps: Deps,
  userId: string,
  mediaKey: string,
  requestedKey: string | undefined,
  artistKey: string | undefined,
  links: MusicLibraryLinks,
) {
  const artist = Boolean(parseMusicBrainzArtistKey(mediaKey))
  const keys = [mediaKey, ...(requestedKey ? [requestedKey] : [])]
  const [requests, follow, held, albumRequests] = await Promise.all([
    // An artist is followed by the member; an album's or a song's request is the library's (ADR 0022).
    artist ? [] : deps.requestsRepo.listForItems(userId, keys),
    artist ? getSubscription(deps, userId, mediaKey) : null,
    readMusicLibraryState(deps, userId, mediaKey, requestedKey, artistKey, links),
    // An artist page marks which of its albums the library is getting; the open ones are few.
    artist ? deps.requestsRepo.listOpenOfTypes(['MusicAlbum']) : [],
  ])
  return {
    request: requests.find((request) => request.status !== 'rejected') ?? null,
    follow,
    ...held,
    albumRequests,
  }
}

// ─── An author's books ──────────────────────────────────────────────────────

/** The books by an author the library holds, matched by the author's id, never by name. */
export function heldBooksByAuthor(books: LibraryBook[], id: string): LibraryBook[] {
  return books.filter(
    ({ authorIds, authorRefs }) => authorIds?.includes(id) || authorRefs?.some((author) => author.id === id),
  )
}

/**
 * The library's open book requests, so an author's page can mark which of their works are being
 * got: their works are listed by the catalogue page by page, so the page picks its own out.
 */
export function listOpenBookRequests(deps: Deps): Promise<RequestRecord[]> {
  return deps.requestsRepo.listOpenOfTypes(['Book', 'AudioBook'])
}
