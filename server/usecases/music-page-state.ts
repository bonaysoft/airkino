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
    song ? [] : deps.musicCollectionsRepo.listLibrary(userId, 'album'),
    album ? deps.musicCollectionsRepo.find(userId, 'airkino', 'favorite-songs') : null,
    // An artist page marks which of its albums the library is getting; the open ones are few.
    artist ? deps.requestsRepo.listOpenByKeyPrefix(['musicbrainz:release-group:']) : [],
  ])
  const favoriteTracks = favorites
    ? ((await deps.musicCollectionsRepo.getDetails(userId, favorites.id))?.tracks ?? [])
    : []
  return {
    request: requests.find((request) => request.status !== 'rejected') ?? null,
    follow: follow ? toSubscription(follow) : null,
    tracks: held?.tracks ?? (artist ? library.tracks : recordings),
    heldAlbum: held?.album ?? null,
    artistAlbums: library.albums.filter((item) => item.artistKey === (artist ? mediaKey : artistKey)),
    savedAlbums: artist ? savedAlbums : savedAlbums.filter((item) => keys.includes(item.externalId)),
    favoriteKeys: favoriteTracks.map((track) => track.mediaKey),
    albumRequests,
  } satisfies Omit<MusicPageState, 'request' | 'albumRequests'> & {
    request: (typeof requests)[number] | null
    albumRequests: typeof albumRequests
  }
}
