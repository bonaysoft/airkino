// What the acquisition use cases are given (ADR 0024): the module's own ports, the storages and
// library it stands on, and what the modules after it (requests, the library's filing) and
// `composition.ts` pass in.
import type { MediaFilesRepo, SongListsRepo, SongsRepo } from '@server/modules/library'
import type { Licensing, Platform } from '@server/modules/platform'
import type { StorageDeps, StoredFileProxy } from '@server/modules/storage'
import type {
  Acquisition,
  DownloadEvents,
  DownloadReconciliationQueue,
  DownloadRequests,
  DownloadSourceContentGateway,
  MusicPlatform,
  StreamBuffer,
} from '../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kinds'

export type Deps = Acquisition &
  AcquisitionKindDeps &
  StorageDeps &
  Pick<Platform, 'leases' | 'siteSettings'> & {
    storedFileProxy: StoredFileProxy
    mediaFilesRepo: MediaFilesRepo
    songsRepo: SongsRepo
    songListsRepo: SongListsRepo
    /** Each media kind's acquisition face (ADR 0024, decision 9). */
    mediaKinds: { acquisition: readonly AcquisitionKind[] }
    /** The cloud a hosted download is queued in, and this instance's address there. */
    licensing: Licensing
    downloadReconciliationQueue?: DownloadReconciliationQueue
    streamBuffer: StreamBuffer
    /** Reads a torrent file a release links to, for a member's local download. */
    downloadSourceContent: DownloadSourceContentGateway
    musicPlatforms: ReadonlyMap<string, MusicPlatform>
    downloadRequests: DownloadRequests
    downloadEvents: DownloadEvents
  }
