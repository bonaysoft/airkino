import type { Acquisition } from '@server/modules/acquisition'
import type { Identity } from '@server/modules/identity'
import type { Library } from '@server/modules/library'
import type { Metadata } from '@server/modules/metadata'
import type { Notifications } from '@server/modules/notifications'
import type { Platform } from '@server/modules/platform'
import type { Storage } from '@server/modules/storage'
import type { SubtitleSourceId } from '@shared/types'
import type {
  BookProgressRepo,
  CalendarSchedulesRepo,
  ConnectorLoginAttemptsRepo,
  ConnectorsRepo,
  DownloadReconciliationQueue,
  DownloadSourceContentGateway,
  ImportItemsRepo,
  ImportListFetcher,
  ImportListsRepo,
  ImportRefCache,
  LibraryEntryImporter,
  LibraryRepo,
  Licensing,
  MusicCollectionsRepo,
  MusicPlatform,
  ReadingCardsRepo,
  RequestsRepo,
  StreamBuffer,
  SubscriptionsRepo,
  SubtitleProvider,
  SubtitleTranslator,
  TitleSummariesRepo,
  TraktGateway,
  ZpanOAuth,
} from './ports'

/**
 * What the use cases outside the modules are given: each module's interface (ADR 0024), and the
 * ports of the code that has not moved into a module yet.
 */
/** The storage module, whose storages and gateways tests that do not touch storages leave out. */
type StorageDeps = Pick<Storage, 'storedFileProxy'> & Partial<Omit<Storage, 'storedFileProxy'>>

export interface Deps extends Platform, Identity, Metadata, Acquisition, Notifications, Library, StorageDeps {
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
  /** Where each member is in each format of a held book. */
  bookProgressRepo: BookProgressRepo
  subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
  subtitleTranslator: SubtitleTranslator
  zpanOAuth?: ZpanOAuth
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
