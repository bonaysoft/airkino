import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Notifications } from '@server/modules/notifications'
import type { Platform } from '@server/modules/platform'
import type { DownloaderKind, IndexerKind, StorageKind, SubtitleSourceId } from '@shared/types'
import type {
  BackgroundTaskQueue,
  BackgroundTasksRepo,
  BookAnnotationsRepo,
  BookLibraryRepo,
  CalendarSchedulesRepo,
  CollectionsRepo,
  ConnectorLoginAttemptsRepo,
  ConnectorSyncJobsRepo,
  ConnectorSyncQueue,
  ConnectorsRepo,
  DispatchLanesRepo,
  DownloaderGateway,
  DownloaderHubGateway,
  DownloadersRepo,
  DownloadReconciliationQueue,
  DownloadSourceContentGateway,
  DownloadsRepo,
  DownloadUploadsRepo,
  FetchedSubtitlesRepo,
  HostedUsageRepo,
  ImportItemsRepo,
  ImportListFetcher,
  ImportListsRepo,
  ImportRefCache,
  IndexerChecksRepo,
  IndexerGateway,
  IndexersRepo,
  LibraryEntryImporter,
  LibraryRepo,
  Licensing,
  MediaFilesRepo,
  MediaSegmentsGateway,
  MediaServerCatalog,
  MusicCollectionsRepo,
  MusicDownloadKeysRepo,
  MusicLibraryRepo,
  MusicPlatform,
  MusicSourcesRepo,
  NodeProofVerifier,
  PlaylistsRepo,
  PlayStateRepo,
  ProofReplayRepo,
  ReadingCardsRepo,
  RequestsRepo,
  StorageGateway,
  StorageScanFilesRepo,
  StorageScanQueue,
  StorageScansRepo,
  StoragesRepo,
  StoredFileAccessCache,
  StoredFileProxy,
  StreamBuffer,
  SubscriptionsRepo,
  SubtitleProvider,
  SubtitlesRepo,
  SubtitleTranslator,
  TitleSummariesRepo,
  TorrentSnapshotsRepo,
  TraktGateway,
  ZpanOAuth,
} from './ports'

/**
 * What the use cases outside the modules are given: each module's interface (ADR 0024), and the
 * ports of the code that has not moved into a module yet.
 */
export interface Deps extends Platform, Identity, Metadata, Notifications {
  backgroundTasksRepo: BackgroundTasksRepo
  backgroundTaskQueue: BackgroundTaskQueue
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  downloadSourceContent: DownloadSourceContentGateway
  nodeProofVerifier: NodeProofVerifier
  proofReplays: ProofReplayRepo
  libraryRepo: LibraryRepo
  readingCardsRepo?: ReadingCardsRepo
  titleSummariesRepo: TitleSummariesRepo
  defer?: (work: () => Promise<void>) => void
  calendarSchedulesRepo: CalendarSchedulesRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
  musicSourcesRepo: MusicSourcesRepo
  connectorSyncJobsRepo: ConnectorSyncJobsRepo
  connectorSyncQueue: ConnectorSyncQueue
  musicCollectionsRepo: MusicCollectionsRepo
  musicDownloadKeysRepo: MusicDownloadKeysRepo
  downloadsRepo: DownloadsRepo
  requestsRepo: RequestsRepo
  downloadReconciliationQueue?: DownloadReconciliationQueue
  /** Leases that keep one worker at a time on a connector login, a sync or a storage's token refresh. */
  dispatchLanesRepo: DispatchLanesRepo
  downloadersRepo: DownloadersRepo
  /** Hosted-download traffic per month; absent in tests that do not meter it. */
  hostedUsageRepo?: HostedUsageRepo
  /** cloud licensing: every instance registers with the built-in cloud (ADR 0012). */
  licensing: Licensing
  storagesRepo?: StoragesRepo
  downloadUploadsRepo?: DownloadUploadsRepo
  mediaFilesRepo: MediaFilesRepo
  /** Albums and tracks the drive holds (Music → Library). */
  musicLibraryRepo: MusicLibraryRepo
  bookLibraryRepo: BookLibraryRepo
  /** Passages members marked in ebooks, and their notes. */
  bookAnnotationsRepo: BookAnnotationsRepo
  mediaServerCatalog: MediaServerCatalog
  /** The built-in Jellyfin server's play state, shared with Jellyfin clients. */
  playStateRepo: PlayStateRepo
  collectionsRepo: CollectionsRepo
  playlistsRepo: PlaylistsRepo
  mediaSegments: MediaSegmentsGateway
  subtitlesRepo: SubtitlesRepo
  fetchedSubtitlesRepo: FetchedSubtitlesRepo
  subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
  subtitleTranslator: SubtitleTranslator
  storageScansRepo: StorageScansRepo
  storageScanFilesRepo: StorageScanFilesRepo
  storageScanQueue: StorageScanQueue
  storageGateways?: Record<StorageKind, StorageGateway>
  zpanOAuth?: ZpanOAuth
  storedFileProxy: StoredFileProxy
  storedFileAccessCache?: StoredFileAccessCache
  downloaderHub?: DownloaderHubGateway
  streamBuffer: StreamBuffer
  indexersRepo: IndexersRepo
  torrentSnapshotsRepo: TorrentSnapshotsRepo
  downloaderGateways: Record<DownloaderKind, DownloaderGateway>
  indexerGateways: Record<IndexerKind, IndexerGateway>
  indexerChecksRepo?: IndexerChecksRepo
  /** Starts automatic fulfilment of a request in the background. */
  requestFulfilmentQueue?: { enqueue(input: { requestId: string }, delaySeconds?: number): Promise<void> }
  /** Members' follows of artists, authors and series. */
  subscriptionsRepo: SubscriptionsRepo
  libraryImporters: { douban: LibraryEntryImporter }
  /** What film connectors and followed lists brought in, to tell new titles from known ones. */
  importItemsRepo: ImportItemsRepo
  importListsRepo: ImportListsRepo
  importRefCache: ImportRefCache
  importListFetcher: ImportListFetcher
  /** Syncs a followed list in the background. */
  importListSyncQueue: { enqueue(input: { userId: string; listId: string }, delaySeconds?: number): Promise<void> }
  /** Trakt with this instance's Trakt app; absent until Admin › Instance sets the Trakt app. */
  trakt?: TraktGateway
  musicPlatforms: ReadonlyMap<string, MusicPlatform>
}
