import { parseMusicBrainzMediaKey } from '@shared/media-key'
import type { Deps } from './deps'
import { resolveManagedMusicSource, resolveMusicTargets } from './media-sources'

export async function readMusicAlbum(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType === 'release-group' && deps.musicDetail && (await resolveManagedMusicSource(deps))) {
    return deps.musicDetail.album(key.mbid)
  }
  return { ...(await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)), degraded: false }
}

export async function readMusicRecording(deps: Deps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key && deps.musicDetail && (await resolveManagedMusicSource(deps))) return deps.musicDetail.recording(key.mbid)
  return deps.musicProvider.recording(await resolveMusicTargets(deps), mediaKey)
}
