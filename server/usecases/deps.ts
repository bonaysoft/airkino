import type { Acquisition, DownloadEvents, DownloadRequests } from '@server/modules/acquisition'
import type { Identity } from '@server/modules/identity'
import type { ItemKeepers, Library, UnfiledUploads } from '@server/modules/library'
import type { Metadata } from '@server/modules/metadata'
import type { Notifications } from '@server/modules/notifications'
import type { EditionUsage, Platform } from '@server/modules/platform'
import type { MediaKinds } from '@server/modules/requests'
import type { Storage } from '@server/modules/storage'
import type { Subscriptions } from '@server/modules/subscriptions'
import type { SubtitleSourceId } from '@shared/types'
import type {
  DownloadReconciliationQueue,
  DownloadSourceContentGateway,
  ImportListFetcher,
  LibraryEntryImporter,
  Licensing,
  MusicPlatform,
  RequestsRepo,
  StreamBuffer,
  SubtitleProvider,
  SubtitleTranslator,
  TraktGateway,
  ZpanOAuth,
} from './ports'

/**
 * What the use cases outside the modules are given: each module's interface (ADR 0024), and the
 * ports of the code that has not moved into a module yet.
 */
/** The storage module, whose storages and gateways tests that do not touch storages leave out. */
type StorageDeps = Pick<Storage, 'storedFileProxy'> & Partial<Omit<Storage, 'storedFileProxy'>>

export interface Deps
  extends Platform,
    Identity,
    Metadata,
    Acquisition,
    Notifications,
    Library,
    Subscriptions,
    StorageDeps {
  connectorLoginQueue: { enqueue(input: { userId: string; attemptId: string }, delaySeconds?: number): Promise<void> }
  downloadSourceContent: DownloadSourceContentGateway
  defer?: (work: () => Promise<void>) => void
  requestsRepo: RequestsRepo
  /** Each media kind's library, acquisition and requests faces (ADR 0024, decision 9). */
  mediaKinds: MediaKinds
  downloadReconciliationQueue?: DownloadReconciliationQueue
  /** cloud licensing: every instance registers with the built-in cloud (ADR 0012). */
  licensing: Licensing
  subtitleProviders: Record<SubtitleSourceId, SubtitleProvider>
  subtitleTranslator: SubtitleTranslator
  zpanOAuth?: ZpanOAuth
  streamBuffer: StreamBuffer
  /** Starts automatic fulfilment of a request in the background. */
  requestFulfilmentQueue?: { enqueue(input: { requestId: string }, delaySeconds?: number): Promise<void> }
  libraryImporters: { douban: LibraryEntryImporter }
  importListFetcher: ImportListFetcher
  /** Trakt with this instance's Trakt app; absent until Admin › Instance sets the Trakt app. */
  trakt?: TraktGateway
  musicPlatforms: ReadonlyMap<string, MusicPlatform>
  /** What counts against Community's limits, read from the modules that own each thing counted. */
  editionUsage: EditionUsage
  /** The requests downloads fetch for (the acquisition module's port, which requests fills). */
  downloadRequests: DownloadRequests
  /** What the requests module and the library do when a download completes, fails or archives a file. */
  downloadEvents: DownloadEvents
  /** What keeps an item the library would sweep: the subscriptions. */
  itemKeepers: ItemKeepers
  /** The uploads the library files: acquisition's. */
  unfiledUploads?: UnfiledUploads
}
