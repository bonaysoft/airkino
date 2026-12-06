// The storage module (ADR 0024): the storages an administrator connects, the gateway of each kind,
// the ZPan authorization a storage is saved with, and opening a stored file for a player.

import type { StorageKind } from '@shared/types/storage'
import type { StorageGateway, StoragesRepo, StoredFileAccessCache, StoredFileProxy } from './ports'

export { archivedFileError, respondWithArchivedFile } from './http/archived-files'
export { credentialsSecret, storageRoutes } from './http/storages'
export type * from './ports'
export { ZpanGrantError, ZpanOAuthError } from './ports'
export {
  checkStorageHealth,
  countedStorages,
  createStorage,
  deleteStorage,
  getStorage,
  getStorageChoice,
  listStorageChoices,
  listStorages,
  parseStorageEtag,
  resolveStorageConfig,
  StorageValidationError,
  storageEtag,
  updateStorage,
} from './usecases/storages'
export {
  ArchivedFileError,
  type ArchivedFileStream,
  openArchivedFile,
  openStoredFile,
  requireStorageGateway,
  STORED_FILE_ACCESS_TTL_SECONDS,
  type StoredFileDeps,
  type StoredFileOpening,
  storedFileAccess,
} from './usecases/stored-files'
export {
  completeZpanAuthorization,
  createZpanSession,
  redeemZpanGrant,
  refreshZpanSessions,
  startZpanAuthorization,
  ZpanAuthorizationError,
  zpanOrigin,
} from './usecases/zpan-authorization'

/** What the storage module gives the rest of the server. */
export interface Storage {
  storagesRepo: StoragesRepo
  storageGateways: Partial<Record<StorageKind, StorageGateway>>
  storedFileProxy: StoredFileProxy
  storedFileAccessCache: StoredFileAccessCache
}
