import type { Env } from '@server/env'
import type { StorageRecord } from '@server/modules/storage'
import type { StorageDirectoryKey } from '@shared/types/storage'
import type { Deps } from './deps'

export async function pickTargetStorage(
  deps: Pick<Deps, 'storagesRepo'>,
  env: Env,
  resourceType: StorageDirectoryKey | null,
  explicitStorageId?: string,
): Promise<StorageRecord | null> {
  const repo = deps.storagesRepo
  if (!repo) return null
  if (explicitStorageId) return repo.getEnabled(explicitStorageId)
  const routedId = resourceType ? env.settings?.storageRouting?.[resourceType] : undefined
  if (routedId) {
    const routed = await repo.getEnabled(routedId)
    if (routed) return routed
  }
  return repo.getDefault()
}
