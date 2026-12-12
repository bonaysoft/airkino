import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { MetadataBusyError, ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import { notify } from '@server/modules/notifications'
import { dispatchJob, enqueueJob, type Job, type JobOutcome } from '@server/modules/platform'
import {
  requireStorageGateway,
  resolveStorageConfig,
  type StoredFile,
  type StoredFilePage,
} from '@server/modules/storage'
import type { StorageScanCollectionType, StorageScanStatus } from '@shared/types/library'
import type { StorageDirectories } from '@shared/types/storage'
import type { ScannedFiles } from '../ports'
import { fileStoredObject, type StorageScanDeps } from './files'
import type { ScanMemo } from './kinds/kind'
import { fileRemoved } from './library-files'
import { prefetchCandidates, type ScannedFile, scanCandidates } from './scan-candidates'

interface StorageScanPayload {
  storageId: string
}

interface StorageScanProgress {
  cursor: string | null
  addedCount: number
  updatedCount: number
  failedCount: number
  unidentifiedCount: number
  removedCount: number
  lastError: string | null
}
type StorageScanJob = Job<StorageScanPayload, StorageScanProgress, never>

export interface StorageScanRecord extends StorageScanPayload, Omit<StorageScanProgress, 'cursor' | 'removedCount'> {
  id: string
  status: StorageScanStatus
  createdAt: number
  finishedAt: number | null
}

const NOT_STARTED: StorageScanProgress = {
  cursor: null,
  addedCount: 0,
  updatedCount: 0,
  failedCount: 0,
  unidentifiedCount: 0,
  removedCount: 0,
  lastError: null,
}

function toRecord(job: Job): StorageScanRecord {
  const scan = job as StorageScanJob
  const { cursor: _cursor, removedCount: _removed, ...counts } = scan.progress ?? NOT_STARTED
  return {
    id: scan.id,
    storageId: scan.payload.storageId,
    ...counts,
    status: scan.status === 'succeeded' ? 'completed' : scan.status,
    createdAt: scan.createdAt,
    finishedAt: scan.finishedAt,
  }
}

export async function createStorageScan(
  deps: StorageScanDeps,
  input: { storageId: string; requestedByUserId: string },
  now = Date.now(),
): Promise<StorageScanRecord> {
  if (!(await requireStoragesRepo(deps).getEnabled(input.storageId))) {
    throw new ResourceNotFoundError('Storage not found.')
  }
  const { job } = await enqueueJob<StorageScanPayload>(
    deps,
    {
      kind: 'storage_scan',
      payload: {
        storageId: input.storageId,
      },
      requestedByUserId: input.requestedByUserId,
    },
    now,
  )
  await dispatchJob(deps, job, now)
  return toRecord(job)
}

export async function runStorageScanJob(
  deps: StorageScanDeps,
  credentialsSecret: string,
  job: Job,
  now: () => number = Date.now,
): Promise<JobOutcome> {
  const { id, payload: scan, progress: saved } = job as StorageScanJob
  const progress = { ...NOT_STARTED, ...(saved ?? {}) }

  let root: string
  let directories: StorageDirectories | undefined
  let page: StoredFilePage
  try {
    const { config } = await resolveStorageConfig(deps, credentialsSecret, scan.storageId)
    root = config.prefix?.replace(/^\/+|\/+$/gu, '') ?? ''
    directories = config.options.directories
    page = await requireStorageGateway(deps, config.kind).listFiles(config, {
      path: root,
      cursor: progress.cursor,
    })
  } catch (error) {
    return { status: 'failed', error: errorMessage(error), progress: { ...progress, lastError: errorMessage(error) } }
  }

  const memo: ScanMemo = new Map()
  await prefetchCandidates(deps, musicFilesIn(deps.scannedFiles, page.files, root, directories), memo)
  const filed = await deps.libraryCatalog.filedPaths(
    scan.storageId,
    page.files.map((file) => file.key),
  )
  for (const file of page.files) {
    const kind = deps.scannedFiles.classify(file.key, root, directories)
    if (kind === 'other') continue
    const object = {
      storageId: scan.storageId,
      key: file.key,
      path: file.key,
      name: file.name,
      sizeBytes: file.sizeBytes,
    }
    if (kind === 'subtitle') {
      try {
        await deps.libraryCatalog.fileSubtitle(object)
      } catch (error) {
        progress.failedCount += 1
        progress.lastError = `${file.key}: ${errorMessage(error)}`
      }
      continue
    }
    let unidentified: { reason: 'no_match' | 'failed'; error: string | null } | null = null
    let filedNow = false
    try {
      const scanned = {
        from: 'scan',
        collectionType: kind,
        path: file.key,
        root,
        directories,
        media: file.media ?? null,
        memo,
      } as const
      filedNow = (await fileStoredObject(deps, scanned, object)) !== null
      if (filedNow) {
        if (filed.has(file.key)) progress.updatedCount += 1
        else progress.addedCount += 1
        await deps.unidentifiedFilesRepo.forget(scan.storageId, file.key, now())
      } else unidentified = { reason: 'no_match', error: null }
    } catch (error) {
      if (error instanceof MetadataBusyError) throw error
      progress.failedCount += 1
      progress.lastError = `${file.key}: ${errorMessage(error)}`
      unidentified = { reason: 'failed', error: errorMessage(error) }
    }
    if (!filedNow && filed.has(file.key)) {
      await deps.libraryCatalog.markFileSeen(scan.storageId, file.key, now())
      if (unidentified?.reason === 'failed') continue
    }
    if (
      unidentified &&
      (await recordUnidentifiedFile(deps, memo, id, scan.storageId, kind, root, directories, file, unidentified, now()))
    ) {
      progress.unidentifiedCount += 1
    }
  }

  progress.cursor = page.cursor
  if (page.cursor !== null) return { status: 'queued', progress }
  progress.removedCount = await forgetFilesTheStorageNoLongerHolds(deps, scan.storageId, job.createdAt)
  await notify(deps, {
    event: 'storage-scan-finished',
    onceKey: `storage-scan-finished:${id}`,
    payload: {
      path: root,
      scan: {
        added: progress.addedCount,
        updated: progress.updatedCount,
        unidentified: progress.unidentifiedCount,
        failed: progress.failedCount,
        removed: progress.removedCount,
      },
    },
  })
  return { status: 'succeeded', progress }
}

function musicFilesIn(
  scannedFiles: ScannedFiles,
  files: readonly StoredFile[],
  root: string,
  directories: StorageDirectories | undefined,
): ScannedFile[] {
  return files.flatMap((file) => {
    if (scannedFiles.classify(file.key, root, directories) !== 'music') return []
    const guess = scannedFiles.read('music', file.key, root, directories)
    return guess ? [{ collectionType: 'music' as const, path: file.key, guess }] : []
  })
}

async function forgetFilesTheStorageNoLongerHolds(
  deps: StorageScanDeps,
  storageId: string,
  scanStartedAt: number,
): Promise<number> {
  let removed = 0
  for (const file of await deps.libraryCatalog.filesOf(storageId)) {
    if (file.updatedAt >= scanStartedAt) continue
    const gone = await deps.libraryCatalog.removeFile(file.id)
    if (!gone) continue
    await deps.events.publish(fileRemoved({ fileId: gone.id, itemId: gone.itemId }))
    removed += 1
  }
  return removed
}

async function recordUnidentifiedFile(
  deps: StorageScanDeps,
  memo: ScanMemo,
  scanId: string,
  storageId: string,
  collectionType: StorageScanCollectionType,
  root: string,
  directories: StorageDirectories | undefined,
  file: StoredFile,
  unidentified: { reason: 'no_match' | 'failed'; error: string | null },
  now: number,
): Promise<boolean> {
  const guess = deps.scannedFiles.read(collectionType, file.key, root, directories)
  if (!guess) return false
  const guessed = await hasLikelyMatch(deps, memo, { collectionType, path: file.key, guess, root, directories })
  return deps.unidentifiedFilesRepo.record({
    id: generateUuidV7(now),
    scanId,
    storageId,
    objectKey: file.key,
    path: file.key,
    name: file.name,
    sizeBytes: file.sizeBytes,
    collectionType,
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

async function hasLikelyMatch(deps: StorageScanDeps, memo: ScanMemo, file: ScannedFile): Promise<boolean> {
  try {
    return (await scanCandidates(deps, file, memo)).some((candidate) => candidate.best)
  } catch {
    return false
  }
}

export async function getStorageScan(deps: StorageScanDeps, id: string): Promise<StorageScanRecord | null> {
  const job = await deps.jobsRepo.get(id)
  return job?.kind === 'storage_scan' ? toRecord(job) : null
}

export async function listStorageScans(deps: StorageScanDeps, input: { page: number; pageSize: number }) {
  const { items, total } = await deps.jobsRepo.list({ kind: 'storage_scan', ...input })
  return { items: items.map(toRecord), total }
}

function requireStoragesRepo(deps: StorageScanDeps) {
  if (!deps.storagesRepo) throw new ResourceUnavailableError('Storages repository is not configured.')
  return deps.storagesRepo
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
