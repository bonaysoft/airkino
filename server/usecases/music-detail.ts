import { parseMusicBrainzMediaKey } from '@shared/media-key'
import type { MusicAlbumDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveManagedMusicSource, resolveMusicTargets } from './media-sources'
import { addonSources } from './metadata-addon-state'
import { MetadataBusyError } from './resource-errors'

export async function readMusicAlbum(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType === 'release-group' && deps.musicDetail && (await resolveManagedMusicSource(deps))) {
    return deps.musicDetail.album(key.mbid, Boolean(await addonSources(deps, 'deezer')))
  }
  return { ...(await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)), degraded: false }
}

export async function readMusicRecording(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key && deps.musicDetail && (await resolveManagedMusicSource(deps))) {
    return deps.musicDetail.recording(key.mbid, Boolean(await addonSources(deps, 'deezer')))
  }
  return deps.musicProvider.recording(await resolveMusicTargets(deps), mediaKey)
}

/** One artist discography for the album's related shelf. */
export async function readRelatedMusicAlbums(deps: Deps, album: MusicAlbumDetails) {
  const mbid = album.artists.find((artist) => artist.id)?.id
  if (!mbid || !deps.artistAlbums || !(await resolveManagedMusicSource(deps))) return []
  const deezer = await addonSources(deps, 'deezer')
  try {
    const result = await deps.artistAlbums.read(mbid, Boolean(deezer))
    return result.albums.filter((item) => item.releaseGroupMbid !== album.releaseGroupMbid).slice(0, 12)
  } catch (error) {
    if (error instanceof MetadataBusyError) throw error
    return []
  }
}
