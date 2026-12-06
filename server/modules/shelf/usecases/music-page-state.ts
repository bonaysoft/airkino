// What the library knows about the work a music page shows: the album it holds, the songs and
// albums of an artist it holds, and what the member saved and liked. The page merges it with the
// member's requests and follows.

import {
  getLibraryAlbum,
  listArtistLibrary,
  listLibraryAlbums,
  listLibraryTracks,
  type MusicLibraryLinks,
} from '@server/modules/library'
import { parseMusicBrainzArtistKey, parseMusicBrainzMediaKey } from '@shared/media-key'
import type { MusicPageState } from '@shared/types/views'
import { likedSongsListId } from '../domain/liked-songs'
import type { ShelfDeps } from './deps'

export type MusicLibraryPageState = Pick<
  MusicPageState,
  'tracks' | 'heldAlbum' | 'artistAlbums' | 'savedAlbumKeys' | 'favoriteKeys'
>

export async function readMusicLibraryState(
  deps: ShelfDeps,
  userId: string,
  mediaKey: string,
  requestedKey: string | undefined,
  artistKey: string | undefined,
  links: MusicLibraryLinks,
): Promise<MusicLibraryPageState> {
  const artist = Boolean(parseMusicBrainzArtistKey(mediaKey))
  const song = parseMusicBrainzMediaKey(mediaKey)?.resourceType === 'recording'
  const album = !artist && !song
  const keys = [mediaKey, ...(requestedKey ? [requestedKey] : [])]
  const [held, recordings, library, savedAlbums, favorites] = await Promise.all([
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
  ])
  return {
    tracks: held?.tracks ?? (artist ? library.tracks : recordings),
    heldAlbum: held?.album ?? null,
    artistAlbums: library.albums.filter((item) => item.artistKey === (artist ? mediaKey : artistKey)),
    savedAlbumKeys: artist ? savedAlbums : savedAlbums.filter((key) => keys.includes(key)),
    favoriteKeys: favorites,
  }
}

/** The albums the member saved, by media key. */
async function savedAlbumKeys(deps: ShelfDeps, userId: string): Promise<string[]> {
  const { rows } = await deps.memberStateRepo.listMarked(userId, { types: ['MusicAlbum'], status: 'all' }, null)
  return rows.filter((row) => row.favoritedAt !== null).map((row) => row.mediaKey)
}

/** The songs the member liked, by media key; reading them makes no list. */
async function likedSongs(deps: ShelfDeps, userId: string): Promise<string[]> {
  const entries = await deps.songListsRepo.entries(await likedSongsListId(userId))
  return entries.map((entry) => entry.song.mediaKey)
}
