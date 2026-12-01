import type { DownloaderKind, IndexerKind, StorageKind } from '@shared/types'
import type { DpopTokenValidator, IdentityRepo, OidcClient } from './identity'
import type {
  BookProvider,
  ConnectorLoginAttemptsRepo,
  ConnectorSyncJobsRepo,
  ConnectorSyncQueue,
  ConnectorsRepo,
  DispatchLanesRepo,
  DownloadDispatchQueue,
  DownloaderGateway,
  DownloaderHubGateway,
  DownloadersRepo,
  DownloadReconciliationQueue,
  DownloadRecordsRepo,
  DownloadSourceContentGateway,
  DownloadsRepo,
  DownloadTaskGateway,
  DownloadUploadsRepo,
  IndexerGateway,
  IndexersRepo,
  LibraryEntryImporter,
  LibraryRepo,
  MediaFilesRepo,
  MediaProvider,
  MediaSourcesRepo,
  MediaSubscriptionsRepo,
  MusicCollectionsRepo,
  MusicConnectorModule,
  MusicDownloadKeysRepo,
  MusicProvider,
  RequestsRepo,
  StorageGateway,
  StoragesRepo,
  TorrentSnapshotsRepo,
} from './ports'

export interface Deps {
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  downloadSourceContent: DownloadSourceContentGateway
  identityRepo: IdentityRepo
  oidcClient: OidcClient
  dpopTokenValidator: DpopTokenValidator
  libraryRepo: LibraryRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
  connectorSyncJobsRepo: ConnectorSyncJobsRepo
  connectorSyncQueue: ConnectorSyncQueue
  musicCollectionsRepo: MusicCollectionsRepo
  musicDownloadKeysRepo: MusicDownloadKeysRepo
  mediaSubscriptionsRepo: MediaSubscriptionsRepo
  downloadRecordsRepo: DownloadRecordsRepo
  downloadsRepo: DownloadsRepo
  requestsRepo: RequestsRepo
  downloadReconciliationQueue?: DownloadReconciliationQueue
  dispatchLanesRepo: DispatchLanesRepo
  downloadDispatchQueue: DownloadDispatchQueue
  downloadersRepo: DownloadersRepo
  storagesRepo?: StoragesRepo
  downloadUploadsRepo?: DownloadUploadsRepo
  mediaFilesRepo: MediaFilesRepo
  storageGateways?: Record<StorageKind, StorageGateway>
  downloaderHub?: DownloaderHubGateway
  indexersRepo: IndexersRepo
  torrentSnapshotsRepo: TorrentSnapshotsRepo
  mediaSourcesRepo: MediaSourcesRepo
  tmdbManagedBaseUrl?: string
  downloaderGateways: Record<DownloaderKind, DownloaderGateway>
  downloadTaskGateways: Partial<Record<DownloaderKind, DownloadTaskGateway>>
  indexerGateways: Record<IndexerKind, IndexerGateway>
  mediaProvider: MediaProvider
  bookProvider: BookProvider
  musicProvider: MusicProvider
  libraryImporters: { douban: LibraryEntryImporter }
  musicConnectors: ReadonlyMap<string, MusicConnectorModule>
}
