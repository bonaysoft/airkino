// Members' lists of songs as the music pages show them: their liked songs and the playlists they
// sync from a music service, each a playlist of the catalog (`jf_custom_lists`) whose entries may
// be songs the library does not hold.

import { likedSongsListId } from '@server/modules/library'
import type {
  MusicCollectionDetails,
  MusicCollectionSummary,
  MusicLibraryTrack,
  MusicTrackRequest,
} from '@shared/types'
import type { Deps } from './deps'
import type { ImportedMusicTrack, ListEntry, SongAvailability, SongInput, SongList, SongRecord } from './ports'
import { requestStage } from './requests'
import { listSyncedPlaylists, type SyncedPlaylist, syncedPlaylistOfList } from './synced-playlists'

/** How the liked songs list is addressed beside synced playlists. */
export const LIKED_SONGS = { provider: 'airkino', externalId: 'favorite-songs', title: 'Favorite Songs' } as const

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())

/** A service's song, as the songs repo records it. */
export function songInput(track: ImportedMusicTrack, refreshed = false): SongInput {
  return {
    provider: track.provider,
    externalId: track.externalId,
    title: track.title,
    artists: track.artists,
    coverUrl: track.coverUrl,
    durationMs: track.durationMs,
    album: track.release
      ? {
          externalId: track.release.externalId,
          title: track.release.title,
          artists: track.release.artists,
          releaseDate: track.release.releaseDate,
          coverUrl: track.release.coverUrl,
          discNumber: track.release.discNumber,
          trackNumber: track.release.trackNumber,
          refreshed,
        }
      : null,
  }
}

/** The member's lists of songs: their liked songs once they liked one, and the playlists they sync. */
export async function listSongLists(deps: Deps, userId: string): Promise<MusicCollectionSummary[]> {
  const [lists, playlists, likedId] = await Promise.all([
    deps.songListsRepo.list(userId),
    listSyncedPlaylists(deps, userId),
    likedSongsListId(userId),
  ])
  const byList = new Map(
    playlists.flatMap((playlist) => (playlist.subscription.listId ? [[playlist.subscription.listId, playlist]] : [])),
  )
  return lists.flatMap((list) => {
    const playlist = byList.get(list.id) ?? null
    if (!playlist && list.id !== likedId) return []
    return [summaryOf(list, list.songCount, playlist)]
  })
}

/** A list of songs with each song, whether it can be fetched, and the member's request for it. */
export async function readSongList(deps: Deps, userId: string, listId: string): Promise<MusicCollectionDetails | null> {
  const list = await deps.songListsRepo.get(userId, listId)
  if (!list) return null
  const likedId = await likedSongsListId(userId)
  const playlist = await syncedPlaylistOfList(deps, userId, listId)
  if (!playlist && listId !== likedId) return null
  const entries = await deps.songListsRepo.entries(listId)
  const [availability, requests] = await Promise.all([
    availabilityOf(
      deps,
      entries.map((entry) => entry.song),
    ),
    requestsByKey(
      deps,
      userId,
      entries.flatMap((entry) => (entry.song.musicbrainz.recordingKey ? [entry.song.musicbrainz.recordingKey] : [])),
    ),
  ])
  return {
    ...summaryOf(list, entries.length, playlist),
    automaticRequests: {
      enabled: playlist?.subscription.action === 'request',
      checkedAt: playlist?.subscription.action === 'request' ? iso(playlist.subscription.checkedAt) : null,
    },
    tracks: entries.map((entry, position) => toLibraryTrack(entry, position, availability, requests)),
  }
}

/** The member's liked songs, as a list of songs. */
export async function readLikedSongs(deps: Deps, userId: string): Promise<MusicCollectionDetails | null> {
  return readSongList(deps, userId, await likedSongsListId(userId))
}

/** A song as a list shows it. */
export function toLibraryTrack(
  entry: ListEntry,
  position: number,
  availability: Map<string, SongAvailability>,
  requests: Map<string, MusicTrackRequest>,
): MusicLibraryTrack {
  const { song } = entry
  const answer = availability.get(song.id)
  const recordingKey = song.musicbrainz.recordingKey
  return {
    id: song.id,
    provider: song.provider,
    externalId: song.externalId,
    mediaKey: song.mediaKey,
    title: song.title,
    artists: song.artists,
    release: song.album
      ? {
          id: song.album.id,
          provider: song.provider,
          externalId: song.album.externalId,
          title: song.album.title,
          artists: song.album.artists,
          releaseDate: song.album.releaseDate,
          releaseType: 'unknown',
          providerReleaseType: null,
          coverUrl: song.album.coverUrl,
          discNumber: song.album.discNumber,
          trackNumber: song.album.trackNumber,
        }
      : null,
    coverUrl: song.coverUrl,
    durationMs: song.durationMs,
    isrcs: [],
    musicbrainz: song.musicbrainz,
    downloadStatus: answer?.status ?? 'unknown',
    downloadReason: answer?.reason ?? null,
    downloadProviderCode: answer?.providerCode ?? null,
    downloadCheckedAt: iso(answer?.checkedAt ?? null),
    position,
    addedAt: new Date(entry.addedAt).toISOString(),
    held: song.held,
    request: recordingKey ? (requests.get(recordingKey) ?? null) : null,
  }
}

function summaryOf(list: SongList, songCount: number, playlist: SyncedPlaylist | null): MusicCollectionSummary {
  const common = {
    id: list.id,
    trackCount: songCount,
    libraryAddedAt: iso(list.createdAt),
    createdAt: new Date(list.createdAt).toISOString(),
    updatedAt: new Date(list.updatedAt).toISOString(),
  }
  if (!playlist) {
    return {
      ...common,
      kind: 'favorites',
      provider: LIKED_SONGS.provider,
      externalId: LIKED_SONGS.externalId,
      title: LIKED_SONGS.title,
      description: null,
      coverUrl: null,
      ownerName: null,
      remoteUpdatedAt: null,
      lastSyncedAt: common.updatedAt,
    }
  }
  return {
    ...common,
    kind: 'playlist',
    provider: playlist.provider,
    externalId: playlist.externalId,
    title: playlist.title,
    description: playlist.description,
    coverUrl: playlist.coverUrl,
    ownerName: playlist.ownerName,
    remoteUpdatedAt: iso(playlist.remoteUpdatedAt),
    lastSyncedAt: iso(playlist.subscription.checkedAt),
  }
}

/** Whether each service's song can be fetched, as the music source of its service answered. */
async function availabilityOf(deps: Deps, songs: SongRecord[]): Promise<Map<string, SongAvailability>> {
  const found = new Map<string, SongAvailability>()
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
