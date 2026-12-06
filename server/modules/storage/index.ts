// The storage module (ADR 0024): the storages an administrator connects, the gateway of each kind,
// the ZPan authorization a storage is saved with, and opening a stored file for a player.

export { archivedFileError, respondWithArchivedFile } from './http/archived-files'
export { credentialsSecret, storageRoutes } from './http/storages'
export type {
  StorageDeps,
  StorageGateway,
  StorageRecord,
  StoredFile,
  StoredFileAccess,
  StoredFilePage,
  StoredFileProxy,
} from './ports'
export { countedStorages, resolveStorageConfig } from './usecases/storages'
export {
  type ArchivedFileStream,
  openArchivedFile,
  openStoredFile,
  requireStorageGateway,
} from './usecases/stored-files'
export { refreshZpanSessions, ZpanAuthorizationError } from './usecases/zpan-authorization'
