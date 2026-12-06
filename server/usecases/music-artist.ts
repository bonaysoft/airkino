import { MetadataBusyError } from '@server/kernel/errors'
import { parseMusicBrainzArtistKey } from '@shared/media-key'
import { artistReleaseKind } from '@shared/music-releases'
import type { MusicArtistDetails, MusicArtistRelease } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicLanguage, resolveMusicTargets } from './media-sources'
import { enabledAddons } from './metadata-addon-state'
import { MusicProviderError } from './ports'

export async function getMusicArtistPage(deps: Deps, mediaKey: string, userId?: string): Promise<MusicArtistDetails> {
  const mbid = parseMusicBrainzArtistKey(mediaKey)
  if (!mbid) throw new MusicProviderError('Invalid artist identifier', 400, 'MUSIC_DETAIL_FAILED')
  if (!deps.musicDetail) {
    const facts = await deps.musicProvider.artist(await resolveMusicTargets(deps), mediaKey, { includeAlbums: false })
    const albums = await deps.artistAlbums?.read(mbid)
    const releases = albums?.albums ?? []
    return {
      ...facts,
      albums: releases,
      essentialAlbums: essentialAlbums(releases),
      photoUrl: albums?.photoUrl ?? null,
      backgroundUrl: null,
      biography: null,
    }
  }
  const language = await resolveMusicLanguage(deps, userId)
  const [artist, addons] = await Promise.all([deps.musicDetail.artist(mbid, language), enabledAddons(deps)])
  const [discography, similarArtists, topTracks] = await Promise.all([
    deps.artistAlbums?.read(artist.mbid),
    deps.musicDetail.similar(artist.mbid).catch(leaveOut),
    deps.musicDetail.topTracks(artist.mbid).catch(leaveOut),
  ])
  const fanart = Boolean(addons.targets.fanart)
  const releases = discography?.albums ?? []
  return {
    ...artist,
    photoUrl: artist.imageSource !== 'fanart' || fanart ? artist.photoUrl : null,
    backgroundUrl: fanart ? artist.backgroundUrl : null,
    albums: releases,
    essentialAlbums: essentialAlbums(releases),
    similarArtists,
    topTracks,
  }
}

/** A shelf the page can do without is left out when AirMeta cannot read it, unless AirMeta is busy. */
function leaveOut(error: unknown): never[] {
  if (error instanceof MetadataBusyError) throw error
  return []
}

/** Up to six of the artist's own studio albums that ListenBrainz has counted, most listened first. */
export function essentialAlbums(releases: MusicArtistRelease[]): MusicArtistRelease[] {
  return releases
    .filter((release) => artistReleaseKind(release) === 'album' && release.listenCount !== null)
    .sort((a, b) => (b.listenCount ?? 0) - (a.listenCount ?? 0))
    .slice(0, 6)
}
