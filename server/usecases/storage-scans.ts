import { generateUuidV7 } from '@server/domain/uuidv7'
import type { StorageScanCollectionType } from '@shared/types'
import type { Deps } from './deps'
import { requireStorageGateway } from './media-server'
import { getActiveTmdbSource } from './media-sources'
import type { ActiveMediaSource, StorageScanPatch, StorageScanRecord, StoredFilePage } from './ports'
import { ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'
import { resolveStorageConfig } from './storages'

/** The queue message that has one page of a scan processed. */
export interface StorageScanMessage {
  type: 'storage_scan'
  scanId: string
  traceparent?: string
}

/** A queued or running scan untouched for this long lost its queue message and is queued again. */
const STALLED_AFTER_MS = 10 * 60 * 1000
const STALLED_RECOVERY_LIMIT = 20

/** Queues a scan of a storage folder, which adds the videos found there to the Jellyfin libraries. */
export async function createStorageScan(
  deps: Deps,
  input: { storageId: string; path: string; collectionType: StorageScanCollectionType; requestedByUserId: string },
  now = Date.now(),
): Promise<StorageScanRecord> {
  if (!(await requireStoragesRepo(deps).getEnabled(input.storageId))) {
    throw new ResourceNotFoundError('Storage not found.')
  }
  const record: StorageScanRecord = {
    id: generateUuidV7(now),
    storageId: input.storageId,
    requestedByUserId: input.requestedByUserId,
    path: input.path.trim().replace(/^\/+|\/+$/gu, ''),
    collectionType: input.collectionType,
    status: 'queued',
    cursor: null,
    addedCount: 0,
    updatedCount: 0,
    failedCount: 0,
    lastError: null,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  }
  await deps.storageScansRepo.create(record)
  await deps.storageScanQueue.enqueue({ scanId: record.id })
  return record
}

/**
 * Scans one page of a scan's listing and adds its videos and subtitles. Returns true when more
 * pages remain, so the caller queues the scan again. A file that cannot be added is counted and
 * the scan goes on; a listing that fails ends the scan as failed.
 */
export async function processStorageScan(
  deps: Deps,
  credentialsSecret: string,
  scanId: string,
  now: () => number = Date.now,
): Promise<boolean> {
  const scan = await deps.storageScansRepo.get(scanId)
  if (!scan || scan.status === 'completed' || scan.status === 'failed') return false

  const base: StorageScanPatch = {
    status: 'running',
    cursor: scan.cursor,
    addedCount: scan.addedCount,
    updatedCount: scan.updatedCount,
    failedCount: scan.failedCount,
    lastError: scan.lastError,
    finishedAt: null,
    updatedAt: now(),
  }
  const running = await deps.storageScansRepo.update(scan.id, scan.updatedAt, base)
  // Another delivery of the same message took the scan.
  if (!running) return false

  let page: StoredFilePage
  let source: ActiveMediaSource
  try {
    source = await getActiveTmdbSource(deps)
    const { config } = await resolveStorageConfig(deps, credentialsSecret, scan.storageId)
    page = await requireStorageGateway(deps, config.kind).listFiles(config, { path: scan.path, cursor: scan.cursor })
  } catch (error) {
    await deps.storageScansRepo.update(scan.id, running.updatedAt, {
      ...base,
      status: 'failed',
      lastError: errorMessage(error),
      finishedAt: now(),
      updatedAt: now(),
    })
    return false
  }

  const patch = { ...base }
  for (const file of page.files) {
    try {
      const outcome = await deps.mediaServerCatalog.addScannedFile(source, scan.collectionType, {
        storageId: scan.storageId,
        key: file.key,
        path: file.key,
        name: file.name,
        sizeBytes: file.sizeBytes,
      })
      if (outcome === 'added') patch.addedCount += 1
      else if (outcome === 'updated') patch.updatedCount += 1
    } catch (error) {
      patch.failedCount += 1
      patch.lastError = `${file.key}: ${errorMessage(error)}`
    }
  }

  const done = page.cursor === null
  await deps.storageScansRepo.update(scan.id, running.updatedAt, {
    ...patch,
    status: done ? 'completed' : 'running',
    cursor: page.cursor,
    finishedAt: done ? now() : null,
    updatedAt: now(),
  })
  return !done
}

export function getStorageScan(deps: Deps, id: string): Promise<StorageScanRecord | null> {
  return deps.storageScansRepo.get(id)
}

export function listStorageScans(deps: Deps, input: { page: number; pageSize: number }) {
  return deps.storageScansRepo.list(input)
}

/** Queues again the scans whose queue message was lost, such as after a failed delivery. */
export async function recoverStorageScans(deps: Deps, now = Date.now()): Promise<number> {
  const stalled = await deps.storageScansRepo.listStalled(now - STALLED_AFTER_MS, STALLED_RECOVERY_LIMIT)
  for (const scan of stalled) await deps.storageScanQueue.enqueue({ scanId: scan.id })
  return stalled.length
}

function requireStoragesRepo(deps: Deps) {
  if (!deps.storagesRepo) throw new ResourceUnavailableError('Storages repository is not configured.')
  return deps.storagesRepo
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
