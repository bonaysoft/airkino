// Builds the metadata module over D1 and AirMeta. Only `server/composition.ts` and the API tests
// import this file: it loads drizzle and the schema, which `index.ts` must not, because every
// use case that reads a source imports `index.ts`.
import type { createDb } from '@server/db/client'
import type { SecretSealer, SiteSettings } from '@server/modules/platform'
import { createAirMetaArtistAlbums } from './gateways/airmeta-artist-albums'
import { createAirMetaBooks } from './gateways/airmeta-books'
import { createAirMetaFilmIds } from './gateways/airmeta-film-ids'
import { createAirMetaMusicCharts } from './gateways/airmeta-music-charts'
import { createAirMetaMusicDetail } from './gateways/airmeta-music-detail'
import { createAirMetaMusicIds } from './gateways/airmeta-music-ids'
import { createAirMetaMusicSearch } from './gateways/airmeta-music-search'
import { AIRMETA_ORIGIN, createAirMetaTransport, type MetadataTransport } from './gateways/airmeta-transport'
import { readDoubanCoverImage } from './gateways/douban-cover'
import { createMetadataCloud } from './gateways/metadata-cloud'
import type { Metadata } from './ports'
import { createAniZipEpisodes } from './providers/anizip'
import { createOpenLibraryBookProvider } from './providers/books'
import { createMetadataAddonsProvider } from './providers/metadata-addons'
import { createMusicBrainzMusicProvider } from './providers/musicbrainz'
import { createTmdbMediaProvider } from './providers/tmdb'
import { createTvmazeAirTimes } from './providers/tvmaze'
import { createMetadataSourcesRepos } from './repos/metadata-sources'
import { holdMetadataCooldown } from './usecases/cooldown'

export { createAirMetaTransport } from './gateways/airmeta-transport'
export { createMetadataSourcesRepos } from './repos/metadata-sources'

type TransportOptions = Parameters<typeof createAirMetaTransport>

export interface MetadataWiring {
  /** AirMeta's origin, when the instance reads one other than the built-in. */
  origin?: string
  /** The instance's registration with the cloud, which AirMeta knows it by. */
  registration: TransportOptions[1]
  signProof: TransportOptions[2]['signProof']
  /** False reads AirMeta's provider listing on every request (the tests' fake AirMeta changes it). */
  cacheListing: boolean
}

/** AirMeta as this instance reaches it: every `/v1/` request carries the instance's identity. */
export function createMetadataTransport({ origin, registration, signProof }: MetadataWiring): MetadataTransport {
  return createAirMetaTransport(origin ?? AIRMETA_ORIGIN, registration, { signProof })
}

export function createMetadata(
  db: ReturnType<typeof createDb>,
  platform: { siteSettings: SiteSettings; secretSealer: SecretSealer },
  transport: MetadataTransport,
  { cacheListing }: Pick<MetadataWiring, 'cacheListing'>,
): Metadata {
  const metadataCloud = createMetadataCloud(transport.origin, transport.fetch, Date.now, {
    cacheListing,
    onBusy: (seconds) => holdMetadataCooldown(platform, seconds, Date.now()),
  })
  const charts = createAirMetaMusicCharts(transport.origin, transport.fetch)
  return {
    ...createMetadataSourcesRepos(db, platform.secretSealer),
    metadataCloud,
    metadataAddons: createMetadataAddonsProvider(transport),
    mediaProvider: createTmdbMediaProvider(metadataCloud, transport),
    bookProvider: createOpenLibraryBookProvider(transport),
    composedBooks: createAirMetaBooks(transport.origin, transport.fetch),
    doubanCover: readDoubanCoverImage,
    musicProvider: createMusicBrainzMusicProvider(transport),
    composedMusicSearch: createAirMetaMusicSearch(transport.origin, transport.fetch),
    musicDetail: createAirMetaMusicDetail(transport.origin, transport.fetch),
    artistAlbums: createAirMetaArtistAlbums(transport.origin, transport.fetch),
    musicCharts: charts.deezer,
    musicCountryCharts: charts.appleMusic,
    spotifyCharts: charts.spotify,
    listenBrainzCharts: charts.listenBrainz,
    musicIds: createAirMetaMusicIds(metadataCloud),
    filmIds: createAirMetaFilmIds(metadataCloud),
    airTimes: createTvmazeAirTimes(transport),
    animeEpisodes: createAniZipEpisodes(transport),
  }
}
