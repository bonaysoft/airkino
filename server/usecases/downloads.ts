import { readConfig } from '@server/config'
import type { Env } from '@server/env'
import { parseMusicTrackResourceRef, resolveTorrentResourceRef } from '@server/security/download-resource-ref'
import { getAirkinoDownloadResourceDirectory } from '@shared/download-metadata'
import { dispatchToHub } from './agent-dispatch'
import type { Deps } from './deps'
import { releaseDownloadStream } from './download-streams'
import { resolveDownloadSource } from './downloaders'
import { hashSecret } from './identity'
import { notifyDownloadFailed } from './notifications'
import {
  type DownloadRecord,
  DownloadSubmissionRejectedError,
  DownloadSubmissionUnknownError,
  StaleWriteError,
} from './ports'
import { assertRequestFulfillable, attachRequestDownload, type RequestActor } from './requests'
import {
  DownloadManagementUnsupportedError,
  DownloadNotTerminalError,
  IdempotencyConflictError,
  ResourceConflictError,
  ResourceNotFoundError,
} from './resource-errors'

export interface CreateDownloadRequest {
  resourceRef: string
  downloaderId: string
  storageId?: string
  /** The approved request this download fulfils. */
  requestId?: string
}

export interface DownloadReconciliationMessage {
  type: 'download_reconciliation'
  userId: string
  downloadId: string
  traceparent?: string
}

const AGENT_STORAGE_REQUIRED = 'An enabled storage is required for airkino_agent downloads.'

export async function createDownload(
  deps: Deps,
  env: Env,
  actor: RequestActor,
  idempotencyKey: string,
  input: CreateDownloadRequest,
): Promise<DownloadRecord> {
  const userId = actor.userId
  const requestHash = await hashSecret(JSON.stringify(input))
  const existing = await deps.downloadsRepo.findByIdempotency(userId, idempotencyKey)
  if (existing) {
    if (existing.requestHash !== requestHash) throw new IdempotencyConflictError()
    if (existing.status === 'submissionUnknown') return recoverDownloadSubmission(deps, env, existing)
    return existing
  }
  const downloader = await deps.downloadersRepo.getEnabled(input.downloaderId)
  if (!downloader) throw new ResourceNotFoundError('Downloader not found.')
  const storage = input.storageId
    ? await deps.storagesRepo?.getEnabled(input.storageId)
    : await deps.storagesRepo?.getDefault()
  if (!storage) throw new ResourceConflictError(AGENT_STORAGE_REQUIRED)
  const targetStorageId = storage.id
  const now = new Date().toISOString()
  const release = input.resourceRef.startsWith('torrent-ref:')
    ? await resolveTorrentResourceRef(
        requiredResourceRefSecret(readConfig(env).downloadResourceRefSecret),
        userId,
        input.resourceRef,
      )
    : null
  const musicKey = parseMusicTrackResourceRef(input.resourceRef)
  if (!release && !musicKey) throw new ResourceConflictError('The resourceRef type is unsupported.')
  if (input.requestId) {
    if (!release) throw new ResourceConflictError('A request is fulfilled with a release download.')
    await assertRequestFulfillable(deps, actor, input.requestId, release)
  }
  const track = musicKey ? await deps.musicCollectionsRepo.getTrackByMediaKey(musicKey) : null
  if (musicKey && !track) throw new ResourceNotFoundError('Music track not found.')
  const unresolvedSpec = release
    ? {
        sourceType: release.sourceType,
        uri: release.uri,
        title: release.title,
        category: release.category,
        tags: downloadTags(release.tags),
      }
    : {
        sourceType: 'http' as const,
        uri: `internal:music-track:${track?.id}`,
        title: track?.title,
        category: 'airkino:music',
        tags: downloadTags([]),
      }
  const resolvedInput = { ...unresolvedSpec, ...(await resolveDownloadSource(deps, unresolvedSpec)) }
  const spec = {
    sourceType: resolvedInput.sourceType,
    uri: resolvedInput.uri,
    title: resolvedInput.title,
    category: resolvedInput.category,
    tags: resolvedInput.tags,
    targetFolder: getAirkinoDownloadResourceDirectory(resolvedInput.category) ?? '',
  }
  if (!deps.downloaderGateways[downloader.kind].supportedSourceTypes.includes(spec.sourceType)) {
    throw new ResourceConflictError('The selected downloader does not support this resource.')
  }
  const record: DownloadRecord = {
    id: crypto.randomUUID(),
    userId,
    idempotencyKey,
    requestHash,
    resourceRef: input.resourceRef,
    resourceKind: release ? 'release' : 'music_track',
    resourceKey: release?.mediaKey ?? musicKey ?? '',
    downloaderId: input.downloaderId,
    storageId: targetStorageId,
    infoHash: null,
    spec,
    status: release ? 'submitting' : 'queued',
    stage: null,
    externalTaskId: null,
    downstreamStatus: null,
    downstreamRevision: null,
    downloadedBytes: 0,
    storageUploadedBytes: 0,
    totalBytes: null,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  }
  if (!(await deps.downloadsRepo.create(record))) {
    const raced = await deps.downloadsRepo.findByIdempotency(userId, idempotencyKey)
    if (!raced || raced.requestHash !== requestHash) throw new IdempotencyConflictError()
    return raced
  }
  if (input.requestId) await attachRequestDownload(deps, input.requestId, record.id)
  return submitDownloadRecord(deps, env, record)
}

/**
 * Runs a failed or canceled release download again. It starts as a new download with the
 * same release, downloader and storage, so nothing of the earlier attempt (its upload
 * sessions or its stream buffer) is replayed; the request it fulfils moves to it and the
 * earlier download is deleted.
 */
/** Runs a failed or canceled download again, on the same downloader unless the retry names another. */
export async function retryDownload(
  deps: Deps,
  env: Env,
  userId: string,
  id: string,
  input: { downloaderId?: string } = {},
): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (current.status !== 'failed' && current.status !== 'canceled') {
    throw new ResourceConflictError('Only a failed or canceled download can be retried.')
  }
  if (current.resourceKind !== 'release') {
    throw new ResourceConflictError('Only a release download can be retried; download the track again instead.')
  }
  const downloaderId = input.downloaderId ?? current.downloaderId
  if (!(await deps.downloadersRepo.getEnabled(downloaderId))) {
    throw new ResourceConflictError(
      input.downloaderId ? 'The downloader is not available.' : 'The download’s downloader is no longer available.',
    )
  }
  if (current.storageId && !(await deps.storagesRepo?.getEnabled(current.storageId))) {
    throw new ResourceConflictError(AGENT_STORAGE_REQUIRED)
  }
  const now = new Date().toISOString()
  const retryId = crypto.randomUUID()
  const record: DownloadRecord = {
    ...current,
    id: retryId,
    downloaderId,
    idempotencyKey: `${current.idempotencyKey}:retry:${retryId}`,
    infoHash: null,
    status: 'submitting',
    stage: null,
    externalTaskId: null,
    downstreamStatus: null,
    downstreamRevision: null,
    downloadedBytes: 0,
    storageUploadedBytes: 0,
    totalBytes: null,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  }
  if (!(await deps.downloadsRepo.create(record))) throw new StaleWriteError()
  await deps.requestsRepo.moveDownload(current.id, record.id, Date.now())
  await deps.downloadsRepo.delete(userId, current.id, current.updatedAt)
  return submitDownloadRecord(deps, env, record)
}

async function submitDownloadRecord(deps: Deps, env: Env, record: DownloadRecord): Promise<DownloadRecord> {
  const userId = record.userId
  try {
    await dispatchToHub(deps, env, record)
    return (
      (await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
        status: 'submitted',
        stage: 'downloading',
      })) ?? record
    )
  } catch (error) {
    if (
      error instanceof DownloadSubmissionUnknownError ||
      (record.resourceKind === 'release' && !(error instanceof DownloadSubmissionRejectedError))
    ) {
      const unknown = await markSubmissionUnknown(deps, record, error)
      await deps.downloadReconciliationQueue?.enqueue({ userId, downloadId: record.id }, 30)
      return unknown
    }
    const message = 'The downloader rejected the download submission.'
    const failed = await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
      status: 'failed',
      error: error instanceof Error ? error.message : message,
      completedAt: new Date().toISOString(),
    })
    if (failed) await notifyDownloadFailed(deps, failed)
    if (error instanceof DownloadSubmissionRejectedError) throw new ResourceConflictError(message, { cause: error })
    throw error
  }
}

export function listDownloads(deps: Deps, userId: string, input: Parameters<Deps['downloadsRepo']['list']>[1]) {
  return deps.downloadsRepo.list(userId, input)
}

export function getDownload(deps: Deps, userId: string, id: string) {
  return deps.downloadsRepo.get(userId, id)
}

export async function processDownloadReconciliation(
  deps: Deps,
  env: Env,
  message: DownloadReconciliationMessage,
): Promise<number | null> {
  const current = await deps.downloadsRepo.get(message.userId, message.downloadId)
  if (!current || isTerminal(current.status)) return null
  if (
    !current.externalTaskId &&
    current.resourceKind === 'release' &&
    ['submitting', 'submissionUnknown'].includes(current.status)
  ) {
    await recoverDownloadSubmission(deps, env, current)
  }
  return null
}

async function markSubmissionUnknown(deps: Deps, record: DownloadRecord, cause?: unknown): Promise<DownloadRecord> {
  const updated = await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
    status: 'submissionUnknown',
    error:
      cause instanceof Error
        ? cause.message
        : 'The downloader may have accepted this task; its submission result is not yet confirmed.',
  })
  return updated ?? (await deps.downloadsRepo.get(record.userId, record.id)) ?? record
}

/**
 * Sends an uncertain submission to the downloader's hub again. The hub keys a
 * pending task by its download id and the agent ignores a task it already
 * runs, so a second delivery starts nothing twice.
 */
async function recoverDownloadSubmission(deps: Deps, env: Env, record: DownloadRecord): Promise<DownloadRecord> {
  const downloader = await deps.downloadersRepo.getEnabled(record.downloaderId)
  if (!downloader) {
    return record.status === 'submitting' ? markSubmissionUnknown(deps, record) : record
  }
  const laneKey = `download-submission:${record.id}`
  const owner = crypto.randomUUID()
  const now = new Date()
  const lease = await deps.dispatchLanesRepo.acquire(
    laneKey,
    owner,
    now.toISOString(),
    new Date(now.getTime() + 30_000).toISOString(),
  )
  if (!lease.acquired) return record
  try {
    const current = await deps.downloadsRepo.get(record.userId, record.id)
    if (!current || current.externalTaskId || !['submitting', 'submissionUnknown'].includes(current.status))
      return current ?? record
    try {
      await dispatchToHub(deps, env, current)
      const updated = await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
        status: 'submitted',
        stage: 'downloading',
        error: null,
      })
      return updated ?? current
    } catch (error) {
      if (error instanceof DownloadSubmissionRejectedError) {
        const failed = await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
          status: 'failed',
          error: error.message,
          completedAt: new Date().toISOString(),
        })
        if (failed) await notifyDownloadFailed(deps, failed)
        return failed ?? current
      }
      const unknown = await markSubmissionUnknown(deps, current, error)
      await deps.downloadReconciliationQueue?.enqueue({ userId: current.userId, downloadId: current.id }, 60)
      return unknown
    }
  } finally {
    const releasedAt = new Date().toISOString()
    await deps.dispatchLanesRepo.release(laneKey, owner, releasedAt, releasedAt)
  }
}

export async function recoverDownloadReconciliations(deps: Deps): Promise<void> {
  for (const download of await deps.downloadsRepo.listReconciliationCandidates(100)) {
    await deps.downloadReconciliationQueue?.enqueue({ userId: download.userId, downloadId: download.id })
  }
}

export async function suspendDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (current.suspensionCreatedAt) return current
  throw new DownloadManagementUnsupportedError('Download management is unsupported.')
}

export async function resumeDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (!current.suspensionCreatedAt) throw new ResourceNotFoundError('Download suspension not found.')
  throw new DownloadManagementUnsupportedError('Download management is unsupported.')
}

export async function cancelDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (current.cancellationCreatedAt) return current
  await deps.downloaderHub?.cancelTask(current.downloaderId, current.id, 'Canceled by user.')
  const updated = await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
    status: 'canceled',
    cancellationCreatedAt: new Date().toISOString(),
    downloadBps: 0,
    storageUploadBps: 0,
  })
  if (!updated) throw new StaleWriteError()
  await releaseDownloadStream(deps, updated)
  return updated
}

export async function deleteDownload(deps: Deps, userId: string, id: string): Promise<void> {
  const current = await ownedDownload(deps, userId, id)
  if (!['completed', 'failed', 'canceled'].includes(current.status)) {
    throw new DownloadNotTerminalError('Only a terminal download can be deleted.')
  }
  if (!(await deps.downloadsRepo.delete(userId, id, current.updatedAt))) throw new StaleWriteError()
}

/**
 * The user a download is managed as: its owner when an administrator manages someone else's
 * download (Admin › Downloads › Tasks), otherwise the actor, who reaches only their own.
 */
export async function managingUserId(
  deps: Deps,
  actor: { userId: string; isAdmin: boolean },
  id: string,
): Promise<string> {
  if (!actor.isAdmin) return actor.userId
  return (await deps.downloadsRepo.findById(id))?.userId ?? actor.userId
}

async function ownedDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await deps.downloadsRepo.get(userId, id)
  if (!current) throw new ResourceNotFoundError('Download not found.')
  return current
}

function isTerminal(status: DownloadRecord['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'canceled'
}

function requiredResourceRefSecret(value: string | undefined): string {
  if (!value) throw new Error('DOWNLOAD_RESOURCE_REF_SECRET is required.')
  return value
}

function downloadTags(tags: readonly string[]): string[] {
  return [...tags]
}
