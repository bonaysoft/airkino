import { MetadataBusyError } from '@server/kernel/errors'
import { isStudioAlbumOrEp } from '@shared/music-releases'
import type { MusicAlbumDetails } from '@shared/types/metadata'
import type { Deps } from './deps'

/** The artist's other studio albums and EPs, from one discography read, for the album's related shelf. */
export async function readRelatedMusicAlbums(deps: Deps, album: MusicAlbumDetails) {
  const mbid = album.artists.find((artist) => artist.id)?.id
  if (!mbid || !deps.artistAlbums) return []
  try {
    const result = await deps.artistAlbums.read(mbid)
    return result.albums
      .filter((item) => isStudioAlbumOrEp(item) && item.releaseGroupMbid !== album.releaseGroupMbid)
      .slice(0, 12)
  } catch (error) {
    if (error instanceof MetadataBusyError) throw error
    return []
  }
}
