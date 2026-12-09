import { parseMusicBrainzMediaKey } from '@shared/media-key'
import { type Metadata, MusicProviderError } from '../ports'

export type MusicReadDeps = Pick<Metadata, 'musicDetail'>

export function readMusicAlbum(deps: MusicReadDeps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType !== 'release-group' && key?.resourceType !== 'release') {
    throw new MusicProviderError('Invalid album identifier', 400, 'MUSIC_DETAIL_FAILED')
  }
  return deps.musicDetail.album(key.mbid, key.resourceType)
}

export function readMusicRecording(deps: MusicReadDeps, mediaKey: string) {
  const key = parseMusicBrainzMediaKey(mediaKey)
  if (key?.resourceType !== 'recording') {
    throw new MusicProviderError('Invalid recording identifier', 400, 'MUSIC_DETAIL_FAILED')
  }
  return deps.musicDetail.recording(key.mbid)
}
