import { MetadataBusyError } from '@server/kernel/errors'
import { resolveMusicTargets } from '@server/modules/metadata'
import { parseMusicBrainzMediaKey } from '@shared/media-key'
import { isStudioAlbumOrEp } from '@shared/music-releases'
import type { MusicAlbumDetails } from '@shared/types'
import type { Deps } from './deps'

export async function readMusicAlbum(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType === 'release-group' && deps.musicDetail) {
    return deps.musicDetail.album(key.mbid)
  }
  return { ...(await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)), degraded: false }
}

export async function readMusicRecording(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key && deps.musicDetail) {
    return deps.musicDetail.recording(key.mbid)
  }
  return deps.musicProvider.recording(await resolveMusicTargets(deps), mediaKey)
}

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
