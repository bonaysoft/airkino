import { parseMusicBrainzArtistKey } from '@shared/media-key'
import type { MusicArtistDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveManagedMusicSource, resolveMusicTargets } from './media-sources'
import { enabledAddons } from './metadata-addon-state'
import { MusicProviderError } from './ports'

export async function getMusicArtistPage(deps: Deps, mediaKey: string, userId?: string): Promise<MusicArtistDetails> {
  const mbid = parseMusicBrainzArtistKey(mediaKey)
  if (!mbid) throw new MusicProviderError('Invalid artist identifier', 400, 'MUSIC_DETAIL_FAILED')
  const source = await resolveManagedMusicSource(deps, userId)
  if (!source || !deps.musicDetail) {
    const {
      deezerIds: _deezer,
      wikidataId: _wiki,
      ...facts
    } = await deps.musicProvider.artist(await resolveMusicTargets(deps), mediaKey, { includeAlbums: false })
    const albums = source ? await deps.artistAlbums?.read(mbid) : null
    return {
      ...facts,
      albums: albums?.albums ?? [],
      photoUrl: albums?.photoUrl ?? null,
      backgroundUrl: null,
      biography: null,
    }
  }
  const [artist, addons] = await Promise.all([deps.musicDetail.artist(mbid, source.language), enabledAddons(deps)])
  const [discography, similarArtists] = await Promise.all([
    deps.artistAlbums?.read(artist.mbid),
    deps.musicDetail.similar(artist.mbid),
  ])
  const fanart = Boolean(addons.targets.fanart)
  return {
    ...artist,
    photoUrl: artist.imageSource !== 'fanart' || fanart ? artist.photoUrl : null,
    backgroundUrl: fanart ? artist.backgroundUrl : null,
    albums: discography?.albums ?? [],
    similarArtists,
  }
}
