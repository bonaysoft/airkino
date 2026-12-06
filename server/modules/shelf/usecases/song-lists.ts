// Members' lists of songs: their liked songs and the lists a synced playlist fills, each a playlist
// of the catalog (`jf_custom_lists`) whose entries may be songs the library does not hold. The
// library keeps the lists and their songs; which list follows a playlist on a music service, and
// whether it requests what it gains, is the subscriptions' to say, and the pages merge the two.

import type { SongInput } from '@server/modules/library'
import type { MusicTrackRequest } from '@shared/types/requests'
import type { MusicCollectionSummary, MusicFavoriteTrackInput, MusicLibraryTrack } from '@shared/types/shelf'
import type { ListEntry, SongList } from '../ports'
import type { ShelfDeps } from './deps'

/** How the liked songs list is addressed beside synced playlists. */
export const LIKED_SONGS = { provider: 'airkino', externalId: 'favorite-songs', title: 'Favorite Songs' } as const

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())

/** A song as a music service describes it. */
export interface ServiceSong {
  provider: string
  externalId: string
  title: string
  artists: string[]
  coverUrl: string | null
  durationMs: number | null
  release: {
    externalId: string
    title: string
    artists: string[]
    releaseDate: string | null
    coverUrl: string | null
    discNumber: number | null
    trackNumber: number | null
  } | null
}

/** A service's song, as the songs repo records it. */
export function songInput(track: ServiceSong, refreshed = false): SongInput {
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

/** The playlist on a music service a list follows, as the page shows it. */
export interface ListSource {
  provider: string
  externalId: string
  title: string
  description: string | null
  coverUrl: string | null
  ownerName: string | null
  /** Epoch ms. */
  remoteUpdatedAt: number | null
  /** When the list was last synced from it, epoch ms. */
  syncedAt: number | null
}

/** Whether a song can be fetched, as the music source of its service answered. */
export interface SongFetchState {
  status: MusicLibraryTrack['downloadStatus']
  reason: MusicLibraryTrack['downloadReason']
  providerCode: string | null
  /** Epoch ms; null when the source gave no answer. */
  checkedAt: number | null
}

/** The member's lists of songs, newest first, with how many songs each has. */
export function listSongLists(deps: ShelfDeps, userId: string): Promise<Array<SongList & { songCount: number }>> {
  return deps.songListsRepo.list(userId)
}

/** A member's list with its songs in order; null when the list is not theirs. */
export async function readSongList(
  deps: ShelfDeps,
  userId: string,
  listId: string,
): Promise<{ list: SongList; entries: ListEntry[] } | null> {
  const list = await deps.songListsRepo.get(userId, listId)
  if (!list) return null
  return { list, entries: await deps.songListsRepo.entries(listId) }
}

/** A list as the music pages list it: the member's liked songs, or the playlist it follows. */
export function songListSummary(list: SongList, songCount: number, source: ListSource | null): MusicCollectionSummary {
  const common = {
    id: list.id,
    trackCount: songCount,
    libraryAddedAt: iso(list.createdAt),
    createdAt: new Date(list.createdAt).toISOString(),
    updatedAt: new Date(list.updatedAt).toISOString(),
  }
  if (!source) {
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
    provider: source.provider,
    externalId: source.externalId,
    title: source.title,
    description: source.description,
    coverUrl: source.coverUrl,
    ownerName: source.ownerName,
    remoteUpdatedAt: iso(source.remoteUpdatedAt),
    lastSyncedAt: iso(source.syncedAt),
  }
}

/** A song as a list shows it, with whether it can be fetched and the member's request for it. */
export function songListTrack(
  entry: ListEntry,
  position: number,
  fetchState: SongFetchState | undefined,
  request: MusicTrackRequest | null,
): MusicLibraryTrack {
  const { song } = entry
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
    downloadStatus: fetchState?.status ?? 'unknown',
    downloadReason: fetchState?.reason ?? null,
    downloadProviderCode: fetchState?.providerCode ?? null,
    downloadCheckedAt: iso(fetchState?.checkedAt ?? null),
    position,
    addedAt: new Date(entry.addedAt).toISOString(),
    held: song.held,
    request,
  }
}

/** Deletes a member's list of songs; false when it is not theirs. */
export async function deleteSongList(deps: ShelfDeps, userId: string, listId: string): Promise<boolean> {
  const list = await deps.songListsRepo.get(userId, listId)
  if (!list) return false
  await deps.songListsRepo.delete(listId)
  return true
}

/** Likes a song or unlikes it: one entry of the member's liked songs. Returns the liked songs' list id. */
export async function setFavoriteSong(
  deps: ShelfDeps,
  userId: string,
  track: MusicFavoriteTrackInput,
  selected: boolean,
): Promise<string> {
  const liked = await deps.songListsRepo.likedSongs(userId)
  if (selected) await deps.songListsRepo.add(liked.id, await songItem(deps, track))
  else {
    const song = await deps.songsRepo.findByMediaKey(track.mediaKey)
    if (song) await deps.songListsRepo.remove(liked.id, song.id)
  }
  return liked.id
}

export async function removeFavoriteSong(deps: ShelfDeps, userId: string, mediaKey: string): Promise<void> {
  const song = await deps.songsRepo.findByMediaKey(mediaKey)
  if (!song) return
  const liked = await deps.songListsRepo.likedSongs(userId)
  await deps.songListsRepo.remove(liked.id, song.id)
}

/**
 * The item of a song a member likes: a MusicBrainz recording's track of its album, or the
 * service's song, recorded as the service describes it.
 */
export async function songItem(
  deps: ShelfDeps,
  track: Pick<MusicFavoriteTrackInput, 'mediaKey'> & Partial<MusicFavoriteTrackInput>,
): Promise<string> {
  const known = await deps.songsRepo.findByMediaKey(track.mediaKey)
  if (known) return known.id
  if (track.provider && track.provider !== 'musicbrainz' && track.externalId && track.title) {
    const [itemId] = await deps.songsRepo.record([
      songInput({
        provider: track.provider,
        externalId: track.externalId,
        title: track.title,
        artists: track.artists ?? [],
        release: track.release
          ? { ...track.release, discNumber: track.release.discNumber, trackNumber: track.release.trackNumber }
          : null,
        coverUrl: track.coverUrl ?? null,
        durationMs: track.durationMs ?? null,
      }),
    ])
    return itemId as string
  }
  return deps.mediaKinds.music.library.itemOf(deps, track.mediaKey)
}
