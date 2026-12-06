import type { Acquisition } from '@server/modules/acquisition'
import type { Identity } from '@server/modules/identity'
import type { Metadata } from '@server/modules/metadata'
import type { Notifications } from '@server/modules/notifications'
import type { Platform } from '@server/modules/platform'
import type { StorageKind, SubtitleSourceId } from '@shared/types'
import type {
  BookAnnotationsRepo,
  BookLibraryRepo,
  CalendarSchedulesRepo,
  CollectionsRepo,
  ConnectorLoginAttemptsRepo,
  ConnectorsRepo,
  DownloadReconciliationQueue,
  DownloadSourceContentGateway,
  FetchedSubtitlesRepo,
  ImportItemsRepo,
  ImportListFetcher,
  ImportListsRepo,
  ImportRefCache,
  LibraryEntryImporter,
  LibraryRepo,
  Licensing,
  MediaFilesRepo,
  MediaSegmentsGateway,
  MediaServerCatalog,
  MusicCollectionsRepo,
  MusicLibraryRepo,
  MusicPlatform,
  PlaylistsRepo,
  PlayStateRepo,
  ReadingCardsRepo,
  RequestsRepo,
  StorageGateway,
  StoragesRepo,
  StoredFileAccessCache,
  StoredFileProxy,
  StreamBuffer,
  SubscriptionsRepo,
  SubtitleProvider,
  SubtitlesRepo,
  SubtitleTranslator,
  TitleSummariesRepo,
  TraktGateway,
  UnidentifiedFilesRepo,
  ZpanOAuth,
} from './ports'

/**
 * What the use cases outside the modules are given: each module's interface (ADR 0024), and the
 * ports of the code that has not moved into a module yet.
 */
export interface Deps extends Platform, Identity, Metadata, Acquisition, Notifications {
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  downloadSourceContent: DownloadSourceContentGateway
  libraryRepo: LibraryRepo
  readingCardsRepo?: ReadingCardsRepo
  titleSummariesRepo: TitleSummariesRepo
  defer?: (work: () => Promise<void>) => void
  calendarSchedulesRepo: CalendarSchedulesRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
  musicCollectionsRepo: MusicCollectionsRepo
  requestsRepo: RequestsRepo
  downloadReconciliationQueue?: DownloadReconciliationQueue
  /** cloud licensing: every instance registers with the built-in cloud (ADR 0012). */
  licensing: Licensing
  storagesRepo?: StoragesRepo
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
  unidentifiedFilesRepo: UnidentifiedFilesRepo
  storageGateways?: Record<StorageKind, StorageGateway>
  zpanOAuth?: ZpanOAuth
  storedFileProxy: StoredFileProxy
  storedFileAccessCache?: StoredFileAccessCache
  streamBuffer: StreamBuffer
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
  /** Trakt with this instance's Trakt app; absent until Admin › Instance sets the Trakt app. */
  trakt?: TraktGateway
  musicPlatforms: ReadonlyMap<string, MusicPlatform>
}
