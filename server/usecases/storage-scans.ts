import { rankScanCandidates } from '@server/domain/scan-match'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import type { SourceTarget } from '@server/modules/metadata'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { StorageScanCollectionType, StorageScanFileGuess } from '@shared/types'
import type { Deps } from './deps'
import { notifyScanUnidentified } from './notifications'
import type { StorageScanPatch, StorageScanRecord, StoredFile, StoredFilePage } from './ports'
import { resolveStorageConfig } from './storages'
import { requireStorageGateway } from './stored-files'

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
    unidentifiedCount: 0,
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
    unidentifiedCount: scan.unidentifiedCount,
    lastError: scan.lastError,
    finishedAt: null,
    updatedAt: now(),
  }
  const running = await deps.storageScansRepo.update(scan.id, scan.updatedAt, base)
  // Another delivery of the same message took the scan.
  if (!running) return false

  let page: StoredFilePage
  let source: SourceTarget
  try {
    source = await resolveSourceTarget(deps, 'tmdb')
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
    let unidentified: { reason: 'no_match' | 'failed'; error: string | null } | null = null
    try {
      const result = await deps.mediaServerCatalog.addScannedFile(source, scan.collectionType, {
        storageId: scan.storageId,
        key: file.key,
        path: file.key,
        name: file.name,
        sizeBytes: file.sizeBytes,
      })
      if (result.outcome === 'added') patch.addedCount += 1
      else if (result.outcome === 'updated') patch.updatedCount += 1
      if (!result.identified) unidentified = { reason: 'no_match', error: null }
    } catch (error) {
      patch.failedCount += 1
      patch.lastError = `${file.key}: ${errorMessage(error)}`
      unidentified = { reason: 'failed', error: errorMessage(error) }
    }
    if (unidentified && (await recordUnidentifiedFile(deps, source, scan, file, unidentified, now()))) {
      patch.unidentifiedCount += 1
    }
  }

  const done = page.cursor === null
  const saved = await deps.storageScansRepo.update(scan.id, running.updatedAt, {
    ...patch,
    status: done ? 'completed' : 'running',
    cursor: page.cursor,
    finishedAt: done ? now() : null,
    updatedAt: now(),
  })
  if (done && saved) await notifyScanUnidentified(deps, patch.unidentifiedCount, scan.path)
  return !done
}

/**
 * Keeps a video file the scan could not identify, so an administrator can match it later.
 * Returns false for a file that is not a video, or one skipped or matched before.
 */
async function recordUnidentifiedFile(
  deps: Deps,
  source: SourceTarget,
  scan: StorageScanRecord,
  file: StoredFile,
  unidentified: { reason: 'no_match' | 'failed'; error: string | null },
  now: number,
): Promise<boolean> {
  const guess = deps.mediaServerCatalog.readScannedFile(scan.collectionType, file.key)
  if (!guess) return false
  const guessed = await hasLikelyMatch(deps, source, scan.collectionType, guess)
  return deps.storageScanFilesRepo.record({
    id: generateUuidV7(now),
    scanId: scan.id,
    storageId: scan.storageId,
    objectKey: file.key,
    path: file.key,
    name: file.name,
    sizeBytes: file.sizeBytes,
    collectionType: scan.collectionType,
    status: 'unidentified',
    reason: unidentified.reason,
    error: unidentified.error,
    guess,
    guessed,
    media: file.media ?? null,
    match: null,
    createdAt: now,
    updatedAt: now,
  })
}

/** Whether a TMDB search for the guessed title finds a candidate the workspace would pick first. */
async function hasLikelyMatch(
  deps: Deps,
  source: SourceTarget,
  collectionType: StorageScanCollectionType,
  guess: StorageScanFileGuess,
): Promise<boolean> {
  if (!guess.title.trim()) return false
  try {
    const results = await deps.mediaProvider.search(source, guess.title)
    return rankScanCandidates(guess, collectionType, results).some((candidate) => candidate.best)
  } catch {
    return false
  }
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
