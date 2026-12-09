import { MetadataBusyError } from '@server/kernel/errors'
import { resolveStorageConfig } from '@server/modules/storage'
import type { StorageDirectories } from '@shared/types/storage'
import { fileStoredObject, type StorageScanDeps } from './files'
import type { ScanMemo } from './kinds/kind'

const RETRY_BATCH = 24

export interface UnidentifiedRetry {
  filed: number
  stillFailing: number
}

export async function retryUnidentifiedFiles(
  deps: StorageScanDeps,
  credentialsSecret: string,
  now: () => number = Date.now,
): Promise<UnidentifiedRetry> {
  const { items } = await deps.unidentifiedFilesRepo.list({
    status: 'unidentified',
    reason: 'failed',
    limit: RETRY_BATCH,
    offset: 0,
    by: 'attempt',
  })
  const failed = items.filter((file) => file.reason === 'failed')
  if (failed.length === 0) return { filed: 0, stillFailing: 0 }

  const memo: ScanMemo = new Map()
  const folders = new Map<string, { root: string; directories?: StorageDirectories }>()
  let filed = 0
  let stillFailing = 0
  for (const file of failed) {
    const at = now()
    const where = await folderOfStorage(deps, credentialsSecret, file.storageId, folders)
    try {
      const stored = await fileStoredObject(
        deps,
        {
          from: 'scan',
          collectionType: file.collectionType,
          path: file.objectKey,
          root: where.root,
          directories: where.directories,
          media: file.media,
          memo,
        },
        {
          storageId: file.storageId,
          key: file.objectKey,
          path: file.objectKey,
          name: file.name,
          sizeBytes: file.sizeBytes,
        },
      )
      if (stored) {
        filed += 1
        await deps.unidentifiedFilesRepo.forget(file.storageId, file.objectKey, at)
        continue
      }
      await deps.unidentifiedFilesRepo.record({ ...file, reason: 'no_match', error: null, updatedAt: at })
    } catch (error) {
      if (error instanceof MetadataBusyError) throw error
      await deps.unidentifiedFilesRepo.record({
        ...file,
        reason: 'failed',
        error: errorMessage(error),
        updatedAt: at,
      })
      stillFailing += 1
    }
  }
  return { filed, stillFailing }
}

async function folderOfStorage(
  deps: StorageScanDeps,
  credentialsSecret: string,
  storageId: string,
  known: Map<string, { root: string; directories?: StorageDirectories }>,
): Promise<{ root: string; directories?: StorageDirectories }> {
  const found = known.get(storageId)
  if (found) return found
  const { config } = await resolveStorageConfig(deps, credentialsSecret, storageId)
  const where = { root: config.prefix?.replace(/^\/+|\/+$/gu, '') ?? '', directories: config.options.directories }
  known.set(storageId, where)
  return where
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
