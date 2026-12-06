// Builds the acquisition module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads drizzle and the schema, which `index.ts` must not.
import type { createDb } from '@server/db/client'
import type { LiveEventsGateway } from '@server/modules/platform'
import { createDownloaderHubGateway } from './gateways/downloader-hub'
import { downloaderGateways } from './gateways/downloaders'
import { indexerGateways } from './gateways/indexers'
import { createNodeProofVerifier } from './gateways/node-proof'
import type { Acquisition } from './ports'
import { createDownloadUploadsRepo } from './repos/download-uploads'
import { createDownloadersRepo } from './repos/downloaders'
import { createDownloadsRepo } from './repos/downloads'
import { createHostedUsageRepo } from './repos/hosted-usage'
import { createIndexerChecksRepo } from './repos/indexer-checks'
import { createIndexersRepo } from './repos/indexers'
import { createMusicSourcesRepo } from './repos/music-sources'
import { createReleaseSearchesRepo } from './repos/release-searches'
import { createSongAvailabilityRepo } from './repos/song-availability'
import { withLiveDownloaders, withLiveDownloads } from './usecases/live-events'

export { createDownloaderHubGateway } from './gateways/downloader-hub'
export { createDownloadUploadsRepo } from './repos/download-uploads'
export { createDownloadersRepo } from './repos/downloaders'
export { createDownloadsRepo } from './repos/downloads'
export { createIndexersRepo } from './repos/indexers'
export { createMusicSourcesRepo } from './repos/music-sources'
export { createReleaseSearchesRepo } from './repos/release-searches'

/**
 * The module over D1; without a hub binding, nothing reaches the downloaders' nodes. Downloads
 * and downloaders announce their changes on the LiveHub `live`, when one is bound.
 */
export function createAcquisition(
  db: ReturnType<typeof createDb>,
  hub: Parameters<typeof createDownloaderHubGateway>[0] | undefined,
  live?: LiveEventsGateway,
): Acquisition {
  return {
    downloadsRepo: withLiveDownloads(createDownloadsRepo(db), live),
    downloadUploadsRepo: createDownloadUploadsRepo(db),
    downloadersRepo: withLiveDownloaders(createDownloadersRepo(db), live),
    downloaderHub: hub ? createDownloaderHubGateway(hub) : undefined,
    downloaderGateways,
    nodeProofVerifier: createNodeProofVerifier(),
    hostedUsageRepo: createHostedUsageRepo(db),
    indexersRepo: createIndexersRepo(db),
    indexerChecksRepo: createIndexerChecksRepo(db),
    indexerGateways,
    musicSourcesRepo: createMusicSourcesRepo(db),
    songAvailabilityRepo: createSongAvailabilityRepo(db),
    releaseSearchesRepo: createReleaseSearchesRepo(db),
  }
}
export { downloadSourceContentGateway } from './gateways/download-source-content'
export { createStreamBuffer } from './gateways/stream-buffer'
export { createMusicPlatformRegistry } from './providers/music-platforms/registry'
