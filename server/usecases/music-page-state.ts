import { likedSongsListId } from '@server/modules/library'
import { parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { MusicPageState } from '@shared/types'
import type { Deps } from './deps'
import {
  getLibraryAlbum,
  listArtistLibrary,
  listLibraryAlbums,
  listLibraryTracks,
  type MusicLibraryLinks,
} from './music-files'
import { toSubscription } from './subscriptions'

export async function readMusicPageState(
  deps: Deps,
  userId: string,
  mediaKey: string,
  requestedKey: string | undefined,
  artistKey: string | undefined,
  links: MusicLibraryLinks,
) {
  const artist = Boolean(parseMusicBrainzArtistKey(mediaKey))
  const song = parseMusicBrainzMediaKey(mediaKey)?.resourceType === 'recording'
  const album = !artist && !song
  const keys = [mediaKey, ...(requestedKey ? [requestedKey] : [])]
  const [requests, follow, held, recordings, library, savedAlbums, favorites, albumRequests] = await Promise.all([
    // An artist is followed by the member; an album's or a song's request is the library's (ADR 0022).
    artist ? [] : deps.requestsRepo.listForItems(userId, keys),
    artist ? deps.subscriptionsRepo.get(userId, mediaKey) : null,
    album ? getLibraryAlbum(deps, mediaKey, links) : null,
    song ? listLibraryTracks(deps, links, mediaKey) : [],
    // An artist page lists the artist's held tracks too, so each album shows what of it is held.
    artist
      ? listArtistLibrary(deps, links, mediaKey)
      : artistKey
        ? listLibraryAlbums(deps).then((albums) => ({ albums, tracks: [] }))
        : { albums: [], tracks: [] },
    song ? [] : savedAlbumKeys(deps, userId),
    album ? likedSongs(deps, userId) : [],
    // An artist page marks which of its albums the library is getting; the open ones are few.
    artist ? deps.requestsRepo.listOpenByKeyPrefix(['musicbrainz:release-group:']) : [],
  ])
  return {
    request: requests.find((request) => request.status !== 'rejected') ?? null,
    follow: follow ? toSubscription(follow) : null,
    tracks: held?.tracks ?? (artist ? library.tracks : recordings),
    heldAlbum: held?.album ?? null,
    artistAlbums: library.albums.filter((item) => item.artistKey === (artist ? mediaKey : artistKey)),
    savedAlbumKeys: artist ? savedAlbums : savedAlbums.filter((key) => keys.includes(key)),
    favoriteKeys: favorites,
    albumRequests,
  } satisfies Omit<MusicPageState, 'request' | 'albumRequests'> & {
    request: (typeof requests)[number] | null
    albumRequests: typeof albumRequests
  }
}

/** The albums the member saved, by media key. */
async function savedAlbumKeys(deps: Deps, userId: string): Promise<string[]> {
  const { rows } = await deps.memberStateRepo.listMarked(userId, { types: ['MusicAlbum'], status: 'all' }, null)
  return rows.filter((row) => row.favoritedAt !== null).map((row) => row.mediaKey)
}

/** The songs the member liked, by media key; reading them makes no list. */
async function likedSongs(deps: Deps, userId: string): Promise<string[]> {
  const entries = await deps.songListsRepo.entries(await likedSongsListId(userId))
  return entries.map((entry) => entry.song.mediaKey)
}
