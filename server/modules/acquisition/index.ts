// The acquisition module (ADR 0024): what is searched for, where it is downloaded, and the
// downloads, their uploads and the hosted traffic they meter. Most of its use cases and routes
// still live in `server/usecases/` and `server/http/` while the code they call (requests, the
// library, storage) is cut into modules; they reach it through this file.
import type { DownloaderKind, IndexerKind } from '@shared/types'
import type {
  DownloaderGateway,
  DownloaderHubGateway,
  DownloadersRepo,
  DownloadsRepo,
  DownloadUploadsRepo,
  HostedUsageRepo,
  IndexerChecksRepo,
  IndexerGateway,
  IndexersRepo,
  MusicSourcesRepo,
  NodeProofVerifier,
  ReleaseSearchesRepo,
  SongAvailabilityRepo,
} from './ports'

export { type NewDownloadInput, newDownloadRecord } from './domain/download'
export * from './ports'
export { meterHostedTraffic } from './usecases/hosted-usage'
export * from './usecases/kinds'
export type { VideoSearchPlan, VideoWanted } from './usecases/video-release-search'

/** What the acquisition module gives the rest of the server. */
export interface Acquisition {
  downloadsRepo: DownloadsRepo
  downloadUploadsRepo?: DownloadUploadsRepo
  downloadersRepo: DownloadersRepo
  downloaderHub?: DownloaderHubGateway
  downloaderGateways: Record<DownloaderKind, DownloaderGateway>
  nodeProofVerifier: NodeProofVerifier
  /** Hosted-download traffic per month; absent in tests that do not meter it. */
  hostedUsageRepo?: HostedUsageRepo
  indexersRepo: IndexersRepo
  indexerChecksRepo?: IndexerChecksRepo
  indexerGateways: Record<IndexerKind, IndexerGateway>
  musicSourcesRepo: MusicSourcesRepo
  songAvailabilityRepo: SongAvailabilityRepo
  releaseSearchesRepo: ReleaseSearchesRepo
}
