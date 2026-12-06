// The storage module (ADR 0024): the storages an administrator connects, the gateway of each kind,
// and opening a stored file for a player.

import type { StorageKind } from '@shared/types'
import type { StorageGateway, StoragesRepo, StoredFileAccessCache, StoredFileProxy } from './ports'

export type * from './ports'
export { ZpanGrantError, ZpanOAuthError } from './ports'
export {
  openStoredFile,
  requireStorageGateway,
  STORED_FILE_ACCESS_TTL_SECONDS,
  type StoredFileDeps,
  type StoredFileOpening,
  storedFileAccess,
} from './usecases/stored-files'

/** What the storage module gives the rest of the server. */
export interface Storage {
  storagesRepo: StoragesRepo
  storageGateways: Partial<Record<StorageKind, StorageGateway>>
  storedFileProxy: StoredFileProxy
  storedFileAccessCache: StoredFileAccessCache
}
