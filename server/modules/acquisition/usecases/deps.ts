// What the acquisition use cases are given (ADR 0024): the module's own ports, the modules it
// uses, the events it publishes (ADR 0025), and what `composition.ts` passes in from the runtime.
import type { MediaFilesRepo, SongsRepo } from '@server/modules/library'
import type { Events, Licensing, Platform } from '@server/modules/platform'
import type { Shelf } from '@server/modules/shelf'
import type { StorageDeps, StoredFileProxy } from '@server/modules/storage'
import type {
  Acquisition,
  DownloadReconciliationQueue,
  DownloadSourceContentGateway,
  MusicPlatform,
  StreamBuffer,
} from '../ports'
import type { AcquisitionKind, AcquisitionKindDeps } from './kinds'

export type Deps = Acquisition &
  AcquisitionKindDeps &
  StorageDeps &
  Pick<Platform, 'leases' | 'siteSettings'> &
  Pick<Shelf, 'songListsRepo' | 'listedSongsRepo'> & {
    storedFileProxy: StoredFileProxy
    mediaFilesRepo: MediaFilesRepo
    songsRepo: SongsRepo
    /** Each media kind's acquisition face (ADR 0024, decision 9). */
    mediaKinds: { acquisition: readonly AcquisitionKind[] }
    /** The cloud a hosted download is queued in, and this instance's address there. */
    licensing: Licensing
    downloadReconciliationQueue?: DownloadReconciliationQueue
    streamBuffer: StreamBuffer
    /** Reads a torrent file a release links to, for a member's local download. */
    downloadSourceContent: DownloadSourceContentGateway
    musicPlatforms: ReadonlyMap<string, MusicPlatform>
    /** Tells the library and the requests what became of a download. */
    events: Events
  }
