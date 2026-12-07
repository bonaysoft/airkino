import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import type { SourceTarget } from '@server/modules/metadata'
import { resolveSourceTarget } from '@server/modules/metadata'
import { notify } from '@server/modules/notifications'
import { dispatchJob, enqueueJob, type Job, type JobOutcome } from '@server/modules/platform'
import {
  requireStorageGateway,
  resolveStorageConfig,
  type StoredFile,
  type StoredFilePage,
} from '@server/modules/storage'
import type { StorageScanCollectionType, StorageScanFileGuess, StorageScanStatus } from '@shared/types/library'
import { rankScanCandidates } from '../domain/scan-match'
import { fileStoredObject, type StorageScanDeps } from './files'

/** What a storage scan job is told to scan. */
interface StorageScanPayload {
  storageId: string
  path: string
  collectionType: StorageScanCollectionType
}

/** How far a scan has got: where the next page of the listing starts, and what it counted. */
interface StorageScanProgress {
  /** Null before the first page and after the last. */
  cursor: string | null
  addedCount: number
  updatedCount: number
  failedCount: number
  unidentifiedCount: number
  lastError: string | null
}
type StorageScanJob = Job<StorageScanPayload, StorageScanProgress, never>

/** A scan of a storage folder, as its job holds it. */
export interface StorageScanRecord extends StorageScanPayload, Omit<StorageScanProgress, 'cursor'> {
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
  lastError: null,
}

function toRecord(job: Job): StorageScanRecord {
  const scan = job as StorageScanJob
  const { cursor: _cursor, ...counts } = scan.progress ?? NOT_STARTED
  return {
    id: scan.id,
    ...scan.payload,
    ...counts,
    status: scan.status === 'succeeded' ? 'completed' : scan.status,
    createdAt: scan.createdAt,
    finishedAt: scan.finishedAt,
  }
}

/** Queues a scan of a storage folder, which files the videos found there in the library. */
export async function createStorageScan(
  deps: StorageScanDeps,
  input: { storageId: string; path: string; collectionType: StorageScanCollectionType; requestedByUserId: string },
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
        path: input.path.trim().replace(/^\/+|\/+$/gu, ''),
        collectionType: input.collectionType,
      },
      requestedByUserId: input.requestedByUserId,
    },
    now,
  )
  await dispatchJob(deps, job, now)
  return toRecord(job)
}

/**
 * Scans one page of a scan's listing and adds its videos and subtitles; a scan with pages left
 * goes back in the queue with where it has got to. A file that cannot be added is counted and
 * the scan goes on; a listing that fails ends the scan as failed.
 */
export async function runStorageScanJob(
  deps: StorageScanDeps,
  credentialsSecret: string,
  job: Job,
  now: () => number = Date.now,
): Promise<JobOutcome> {
  const { id, payload: scan, progress: saved } = job as StorageScanJob
  const progress = { ...(saved ?? NOT_STARTED) }

  let page: StoredFilePage
  let source: SourceTarget
  try {
    source = await resolveSourceTarget(deps, 'tmdb')
    const { config } = await resolveStorageConfig(deps, credentialsSecret, scan.storageId)
    page = await requireStorageGateway(deps, config.kind).listFiles(config, {
      path: scan.path,
      cursor: progress.cursor,
    })
  } catch (error) {
    return { status: 'failed', error: errorMessage(error), progress: { ...progress, lastError: errorMessage(error) } }
  }

  const filed = await deps.libraryCatalog.filedPaths(
    scan.storageId,
    page.files.map((file) => file.key),
  )
  for (const file of page.files) {
    let unidentified: { reason: 'no_match' | 'failed'; error: string | null } | null = null
    const object = {
      storageId: scan.storageId,
      key: file.key,
      path: file.key,
      name: file.name,
      sizeBytes: file.sizeBytes,
    }
    try {
      const type = deps.scannedFiles.classify(file.key)
      if (type === 'subtitle') await deps.libraryCatalog.fileSubtitle(object)
      else if (type === 'video') {
        const scanned = {
          from: 'scan',
          collectionType: scan.collectionType,
          path: file.key,
          media: file.media ?? null,
        } as const
        if (await fileStoredObject(deps, scanned, object)) {
          if (filed.has(file.key)) progress.updatedCount += 1
          else progress.addedCount += 1
        } else unidentified = { reason: 'no_match', error: null }
      }
    } catch (error) {
      progress.failedCount += 1
      progress.lastError = `${file.key}: ${errorMessage(error)}`
      unidentified = { reason: 'failed', error: errorMessage(error) }
    }
    if (unidentified && (await recordUnidentifiedFile(deps, source, id, scan, file, unidentified, now()))) {
      progress.unidentifiedCount += 1
    }
  }

  progress.cursor = page.cursor
  if (page.cursor !== null) return { status: 'queued', progress }
  await notify(deps, {
    event: 'storage-scan-finished',
    // A scan job finishes once; told again (the job run twice), nobody hears twice.
    onceKey: `storage-scan-finished:${id}`,
    payload: {
      path: scan.path,
      scan: {
        added: progress.addedCount,
        updated: progress.updatedCount,
        unidentified: progress.unidentifiedCount,
        failed: progress.failedCount,
      },
    },
  })
  return { status: 'succeeded', progress }
}

/**
 * Keeps a video file the scan could not identify, so an administrator can match it later.
 * Returns false for a file that is not a video, or one skipped or matched before.
 */
async function recordUnidentifiedFile(
  deps: StorageScanDeps,
  source: SourceTarget,
  scanId: string,
  scan: StorageScanPayload,
  file: StoredFile,
  unidentified: { reason: 'no_match' | 'failed'; error: string | null },
  now: number,
): Promise<boolean> {
  const guess = deps.scannedFiles.read(scan.collectionType, file.key)
  if (!guess) return false
  const guessed = await hasLikelyMatch(deps, source, scan.collectionType, guess)
  return deps.unidentifiedFilesRepo.record({
    id: generateUuidV7(now),
    scanId,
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
  deps: StorageScanDeps,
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
