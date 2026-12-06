// A member's music: the playlists they sync and their liked songs, each a playlist of the catalog
// whose songs may be ones the library lacks. Saved albums are works the member marked saved, which
// the library's Saved lists read (`/library/items`).

import type { MusicCollectionDetails, MusicCollectionSummary, MusicFavoriteTrackInput } from '@shared/types'
import type { Deps } from './deps'
import { musicKind } from './media-kinds'
import { listSongLists, readLikedSongs, readSongList, songInput } from './song-lists'

/** The member's playlists: the ones they sync and their liked songs. */
export function listMusicCollections(deps: Deps, userId: string): Promise<MusicCollectionSummary[]> {
  return listSongLists(deps, userId)
}

export function getMusicCollection(deps: Deps, userId: string, id: string): Promise<MusicCollectionDetails | null> {
  return readSongList(deps, userId, id)
}

/** Stops syncing a playlist into the member's music; their liked songs are emptied. */
export async function removeMusicCollection(deps: Deps, userId: string, id: string): Promise<boolean> {
  const list = await deps.songListsRepo.get(userId, id)
  if (!list) return false
  const playlist = await deps.connectorPlaylistsRepo.findByList(id)
  const now = Date.now()
  if (playlist) {
    await deps.connectorPlaylistsRepo.setRequestingSongs(playlist.id, false, now)
    await deps.connectorPlaylistsRepo.setList(playlist.id, null, now)
  }
  await deps.songListsRepo.delete(id)
  return true
}

export function getFavoriteSongs(deps: Deps, userId: string): Promise<MusicCollectionDetails | null> {
  return readLikedSongs(deps, userId)
}

/** Likes a song or unlikes it: one entry of the member's liked songs. */
export async function setFavoriteSong(
  deps: Deps,
  userId: string,
  track: MusicFavoriteTrackInput,
  selected: boolean,
): Promise<MusicCollectionDetails | null> {
  const liked = await deps.songListsRepo.likedSongs(userId)
  if (selected) await deps.songListsRepo.add(liked.id, await songItem(deps, track))
  else {
    const song = await deps.songsRepo.findByMediaKey(track.mediaKey)
    if (song) await deps.songListsRepo.remove(liked.id, song.id)
  }
  return readSongList(deps, userId, liked.id)
}

export async function removeFavoriteSong(deps: Deps, userId: string, mediaKey: string): Promise<void> {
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
  deps: Deps,
  track: Pick<MusicFavoriteTrackInput, 'mediaKey'> & Partial<MusicFavoriteTrackInput>,
): Promise<string> {
  const known = await deps.songsRepo.findByMediaKey(track.mediaKey)
  if (known) return known.id
  if (track.provider && track.provider !== 'musicbrainz' && track.externalId && track.title) {
    const [itemId] = await deps.songsRepo.record([
      songInput({
        provider: track.provider,
        externalId: track.externalId,
        mediaKey: track.mediaKey,
        title: track.title,
        artists: track.artists ?? [],
        release: track.release
          ? { ...track.release, discNumber: track.release.discNumber, trackNumber: track.release.trackNumber }
          : null,
        coverUrl: track.coverUrl ?? null,
        durationMs: track.durationMs ?? null,
        isrcs: track.isrcs ?? [],
      }),
    ])
    return itemId as string
  }
  return musicKind.itemOf(deps, track.mediaKey)
}
