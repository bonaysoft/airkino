import { parseMusicBrainzMediaKey } from '@shared/media-key'
import type { Metadata } from '../ports'
import { resolveMusicTargets, type SourceDeps } from './sources'

export type MusicReadDeps = SourceDeps & Pick<Metadata, 'musicDetail' | 'musicProvider'>

export async function readMusicAlbum(deps: MusicReadDeps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType === 'release-group' && deps.musicDetail) {
    return deps.musicDetail.album(key.mbid)
  }
  return { ...(await deps.musicProvider.details(await resolveMusicTargets(deps), mediaKey)), degraded: false }
}

export async function readMusicRecording(deps: MusicReadDeps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key && deps.musicDetail) {
    return deps.musicDetail.recording(key.mbid)
  }
  return deps.musicProvider.recording(await resolveMusicTargets(deps), mediaKey)
}
