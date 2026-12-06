// Opening a stored file with the storage's configuration as the storages use case reads it.
import { openStoredFile as openIn, type StoredFileOpening } from '@server/modules/storage'
import type { Deps } from './deps'
import { resolveStorageConfig } from './storages'

export { requireStorageGateway, type StoredFileAccess, type StoredFileOpening } from '@server/modules/storage'

/** Opens a stored file for a player (see the storage module's openStoredFile). */
export function openStoredFile(
  deps: Deps,
  credentialsSecret: string,
  input: { storageId: string; objectKey: string; located: boolean },
): Promise<StoredFileOpening> {
  return openIn(
    deps,
    async (storageId) => (await resolveStorageConfig(deps, credentialsSecret, storageId)).config,
    input,
  )
}
