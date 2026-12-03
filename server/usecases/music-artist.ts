import type { MusicArtistDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import { fanartTarget } from './metadata'
import { addonSources } from './metadata-addon-state'
import { findArtistArtwork } from './music-artwork'
import type { ArtistProfileSources } from './ports'

/**
 * A MusicBrainz artist with their photo (fanart.tv's when fanart.tv is on and has one, as Deezer's
 * is sometimes a logo; otherwise Deezer's), fanart.tv's wide background, and a Wikipedia biography
 * read through AirMeta's Wikidata and Wikipedia mirrors. What cannot be read is left out.
 */
export async function getMusicArtistPage(deps: Deps, mediaKey: string): Promise<MusicArtistDetails> {
  const [lookup, wikipedia, fanart] = await Promise.all([
    resolveMusicTargets(deps).then((targets) => deps.musicProvider.artist(targets, mediaKey)),
    addonSources(deps, 'wikipedia'),
    fanartTarget(deps).catch(() => null),
  ])
  const sources: ArtistProfileSources = wikipedia ?? {}
  const { deezerIds, wikidataId, ...artist } = lookup
  const [photos, art, profile] = await Promise.all([
    findArtistArtwork(deps, [{ key: artist.mediaKey, name: artist.name, deezerIds }]),
    fanart ? deps.metadataAddons.fanartArtist(fanart, artist.mbid).catch(() => null) : null,
    deps.artistProfile.profile(sources, { wikidataId }),
  ])
  return {
    ...artist,
    photoUrl: art?.photoUrl ?? photos.get(artist.mediaKey)?.imageUrl ?? null,
    backgroundUrl: art?.backgroundUrl ?? null,
    biography: profile.biography,
  }
}
