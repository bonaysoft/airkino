import type { MusicArtistDetails } from '@shared/types'
import type { Deps } from './deps'
import { resolveMusicTargets } from './media-sources'
import type { ArtistProfileSources, MetadataProviderId } from './ports'

const PROFILE_PROVIDERS = ['deezer', 'wikidata', 'wikipedia'] as const

/**
 * A MusicBrainz artist with their photo and biography, read through AirMeta's Deezer, Wikidata
 * and Wikipedia mirrors when it lists them. What cannot be read is left out.
 */
export async function getMusicArtistPage(deps: Deps, mediaKey: string): Promise<MusicArtistDetails> {
  const [lookup, listed] = await Promise.all([
    resolveMusicTargets(deps).then((targets) => deps.musicProvider.artist(targets, mediaKey)),
    deps.metadataCloud?.providers() ?? Promise.resolve<MetadataProviderId[]>([]),
  ])
  const sources: ArtistProfileSources = {}
  for (const provider of PROFILE_PROVIDERS) {
    if (listed.includes(provider)) sources[provider] = deps.metadataCloud?.baseUrl(provider)
  }
  const { deezerIds, wikidataId, ...artist } = lookup
  const profile = await deps.artistProfile.profile(sources, { name: artist.name, deezerIds, wikidataId })
  return { ...artist, ...profile }
}
