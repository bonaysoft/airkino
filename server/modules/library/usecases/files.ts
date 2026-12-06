// Filing a stored object in the library, whether a download archived it, a storage scan found it
// or an administrator matched it: its media kind places it, and the one catalog files it.
import type { Notifications } from '@server/modules/notifications'
import type { Platform } from '@server/modules/platform'
import type { StorageDeps } from '@server/modules/storage'
import type { LibraryFileRecord, LibraryVideoItems, StoredObject, UnidentifiedFilesRepo } from '../ports'
import { type FileSource, type LibraryKind, type LibraryKindDeps, locateFile } from './kinds'

/** What filing a stored object reads: the catalog, and the library face of each media kind. */
export type FilingDeps = LibraryKindDeps & { mediaKinds: { library: readonly LibraryKind[] } }

/**
 * What a storage scan and the storages' usage are given besides: the storages, the queue a scan
 * runs on, the channels it reports on, and where its unidentified files wait.
 */
export type StorageScanDeps = FilingDeps &
  StorageDeps &
  Pick<Platform, 'jobsRepo' | 'jobQueue' | 'secretSealer'> &
  Notifications & {
    libraryVideoItems: LibraryVideoItems
    unidentifiedFilesRepo: UnidentifiedFilesRepo
  }

/** Files a stored object where its kind places it; null when no kind files it. */
export async function fileStoredObject(
  deps: FilingDeps,
  source: FileSource,
  object: StoredObject,
): Promise<LibraryFileRecord | null> {
  const placement = await locateFile(deps.mediaKinds.library, deps, source)
  return placement ? deps.libraryCatalog.file(placement, object) : null
}
