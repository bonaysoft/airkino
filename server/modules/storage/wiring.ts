// Builds the storage module over D1. Only `server/composition.ts` and the API tests import this file.
import type { createDb } from '@server/db/client'
import type { SecretSealer } from '@server/modules/platform'
import { storageGateways } from './gateways/storages'
import { createStoredFileAccessCache } from './gateways/stored-file-access-cache'
import { storedFileProxy } from './gateways/stored-file-proxy'
import type { Storage } from './index'
import { createStoragesRepo } from './repos/storages'

export { storageGateways } from './gateways/storages'
export { createStoredFileAccessCache } from './gateways/stored-file-access-cache'
export { createStoragesRepo } from './repos/storages'

export function createStorage(db: ReturnType<typeof createDb>, sealer: SecretSealer): Storage {
  return {
    storagesRepo: createStoragesRepo(db),
    storageGateways,
    storedFileProxy,
    storedFileAccessCache: createStoredFileAccessCache({
      // The DOM lib's CacheStorage hides the Workers one's `default` cache.
      cache: typeof caches === 'undefined' ? undefined : (caches as unknown as { default: Cache }).default,
      sealer,
    }),
  }
}
export { createZpanOAuth } from './gateways/zpan-oauth'
