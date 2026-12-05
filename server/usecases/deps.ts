import type { DownloaderKind, IndexerKind, StorageKind, SubtitleSourceId } from '@shared/types'
import type { Accounts } from './identity'
import type {
  AccountPreferencesRepo,
  AirTimeProvider,
  AnimeEpisodeProvider,
  AppPasswordsRepo,
  ArtistAlbumsProvider,
  ArtistProfileProvider,
  BackgroundTaskQueue,
  BackgroundTasksRepo,
  BookAddonsProvider,
  BookAnnotationsRepo,
  BookIdentitiesRepo,
  BookIdMap,
  BookLibraryRepo,
  BookProvider,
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
  FulfilmentRulesRepo,
  HostedUsageRepo,
  ImportItemsRepo,
  ImportListFetcher,
  ImportListsRepo,
  ImportRefCache,
  IndexerChecksRepo,
  IndexerGateway,
  IndexersRepo,
  InstanceRegistrationsRepo,
  InstanceSettingsRepo,
  LibraryEntryImporter,
  LibraryRepo,
  Licensing,
  MediaFilesRepo,
  MediaProvider,
  MediaSegmentsGateway,
  MediaServerCatalog,
  MediaSourcesRepo,
  MediaSubscriptionsRepo,
  MemberNeverGetRepo,
  MembersRepo,
  MetadataAddonsProvider,
  MetadataCloud,
  MetadataSettingsRepo,
  MusicArtistProfilesRepo,
  MusicArtworkProvider,
  MusicArtworkRepo,
  MusicChartProvider,
  MusicChartSnapshotsRepo,
  MusicCollectionsRepo,
  MusicCountryChartProvider,
  MusicDownloadKeysRepo,
  MusicIdMap,
  MusicLibraryRepo,
  MusicPlatform,
  MusicProvider,
  MusicSourcesRepo,
  NeverGetRepo,
  NodeProofVerifier,
  NotificationQueue,
  NotificationsRepo,
  NotifierGateway,
  NovelCatalogueProvider,
  NovelChapterListsReader,
  NovelFollowsRepo,
  NovelProvider,
  PlayerPreferencesRepo,
  PlaylistsRepo,
  PlayStateRepo,
  ProofReplayRepo,
  ReadingCardsRepo,
  RequestPoliciesRepo,
  RequestsRepo,
  SecretSealer,
  SpotifyChartProvider,
  StorageGateway,
  StorageScanFilesRepo,
  StorageScanQueue,
  StorageScansRepo,
  StoragesRepo,
  StoredFileAccessCache,
  StoredFileProxy,
  StreamBuffer,
  StremioTokensRepo,
  SubtitleProvider,
  SubtitleSettingsRepo,
  SubtitlesRepo,
  SubtitleTranslator,
  TitleSummariesRepo,
  TorrentSnapshotsRepo,
  TraktGateway,
  ZpanOAuth,
} from './ports'

export interface Deps {
  backgroundTasksRepo: BackgroundTasksRepo
  backgroundTaskQueue: BackgroundTaskQueue
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  downloadSourceContent: DownloadSourceContentGateway
  accounts: Accounts
  nodeProofVerifier: NodeProofVerifier
  proofReplays: ProofReplayRepo
  libraryRepo: LibraryRepo
  bookIdentitiesRepo?: BookIdentitiesRepo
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
  mediaSubscriptionsRepo: MediaSubscriptionsRepo
  downloadsRepo: DownloadsRepo
  requestsRepo: RequestsRepo
  downloadReconciliationQueue?: DownloadReconciliationQueue
  /** Leases that keep one worker at a time on a connector login, a sync or a storage's token refresh. */
  dispatchLanesRepo: DispatchLanesRepo
  downloadersRepo: DownloadersRepo
  instanceRegistrationsRepo: InstanceRegistrationsRepo
  instanceSettingsRepo: InstanceSettingsRepo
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
  subtitleSettingsRepo: SubtitleSettingsRepo
  subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
  subtitleTranslator: SubtitleTranslator
  playerPreferencesRepo: PlayerPreferencesRepo
  accountPreferencesRepo: AccountPreferencesRepo
  appPasswordsRepo: AppPasswordsRepo
  storageScansRepo: StorageScansRepo
  storageScanFilesRepo: StorageScanFilesRepo
  storageScanQueue: StorageScanQueue
  stremioTokensRepo: StremioTokensRepo
  storageGateways?: Record<StorageKind, StorageGateway>
  zpanOAuth?: ZpanOAuth
  storedFileProxy: StoredFileProxy
  storedFileAccessCache?: StoredFileAccessCache
  downloaderHub?: DownloaderHubGateway
  streamBuffer: StreamBuffer
  indexersRepo: IndexersRepo
  torrentSnapshotsRepo: TorrentSnapshotsRepo
  mediaSourcesRepo: MediaSourcesRepo
  metadataSettingsRepo: MetadataSettingsRepo
  metadataAddons: MetadataAddonsProvider
  /** AirMeta, the metadata mirror the official mode reads. */
  metadataCloud?: MetadataCloud
  downloaderGateways: Record<DownloaderKind, DownloaderGateway>
  indexerGateways: Record<IndexerKind, IndexerGateway>
  indexerChecksRepo?: IndexerChecksRepo
  fulfilmentRulesRepo?: FulfilmentRulesRepo
  neverGetRepo?: NeverGetRepo
  /** Each member's own never-get list, which their imports respect. */
  memberNeverGetRepo?: MemberNeverGetRepo
  requestPoliciesRepo?: RequestPoliciesRepo
  /** Admin › Users: the library's members. */
  membersRepo?: MembersRepo
  /** Starts automatic fulfilment of a request in the background. */
  requestFulfilmentQueue?: { enqueue(input: { requestId: string }, delaySeconds?: number): Promise<void> }
  mediaProvider: MediaProvider
  bookProvider: BookProvider
  /** Douban Book and Google Books, which add to what Open Library knows of a book. */
  bookAddons?: BookAddonsProvider
  musicProvider: MusicProvider
  artistProfile: ArtistProfileProvider
  /** Kept artist profile extras (background, fallback photo, biography) per MusicBrainz artist. */
  musicArtistProfilesRepo?: MusicArtistProfilesRepo
  /** Deezer's album covers and artist photos, read through AirMeta. */
  musicArtwork?: MusicArtworkProvider
  /** Kept album covers and artist photos, keyed by subject key. */
  musicArtworkRepo?: MusicArtworkRepo
  /** Deezer's music charts, read through AirMeta. */
  artistAlbums?: ArtistAlbumsProvider
  musicCharts?: MusicChartProvider
  /** Apple Music's country charts, read through AirMeta. */
  musicCountryCharts?: MusicCountryChartProvider
  /** Spotify's country song charts from kworb.net, read through AirMeta. */
  spotifyCharts?: SpotifyChartProvider
  /** Kept music chart snapshots in D1, refreshed in the background. */
  musicChartSnapshotsRepo?: MusicChartSnapshotsRepo
  /** AirMeta's map of Deezer, Spotify and Apple Music ids to MusicBrainz ids. */
  musicIds?: MusicIdMap
  /** AirMeta's map of ISBNs and Douban books to Open Library works. */
  bookIds?: BookIdMap
  airTimes: AirTimeProvider
  /** Web novels from 起点 and 晋江, read through AirMeta. */
  novelProvider: NovelProvider
  novelCatalogue?: NovelCatalogueProvider
  /** Many followed novels' chapter directories at once, through AirMeta's batch endpoint. */
  novelChapterLists?: NovelChapterListsReader
  /** Members' follows of web novels, and what the follow check last saw of each. */
  novelFollowsRepo?: NovelFollowsRepo
  animeEpisodes: AnimeEpisodeProvider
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
  /** Admin › Notifications and members' own channels; absent, nothing is notified. */
  notificationsRepo?: NotificationsRepo
  notifier?: NotifierGateway
  notificationQueue?: NotificationQueue
  /** Seals notification channels' credentials; absent, a channel with credentials cannot be saved or used. */
  secretSealer?: SecretSealer
}
