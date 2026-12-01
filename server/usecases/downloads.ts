import { readConfig } from '@server/config'
import type { Env } from '@server/env'
import { parseMusicTrackResourceRef, resolveTorrentResourceRef } from '@server/security/download-resource-ref'
import { issueDownloadUploadToken } from '@server/security/download-upload-token'
import { DEFAULT_MUSIC_DOWNLOAD_QUALITY, getAirkinoDownloadResourceDirectory } from '@shared/download-metadata'
import type { DownloadTaskSummary } from '@shared/types'
import type { Deps } from './deps'
import { resolveDownloadSource, submitDownload } from './downloaders'
import { hashSecret } from './identity'
import { submitMusicTrackDownload } from './music-downloads'
import {
  type DownloadRecord,
  DownloadSubmissionRejectedError,
  DownloadSubmissionUnknownError,
  StaleWriteError,
} from './ports'
import {
  assertRequestFulfillable,
  attachRequestDownload,
  type RequestActor,
  settleRequestForDownload,
} from './requests'
import {
  DownloadManagementUnsupportedError,
  DownloadNotTerminalError,
  IdempotencyConflictError,
  ResourceConflictError,
  ResourceNotFoundError,
  ResourceUpstreamError,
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
    if (existing.status === 'submissionUnknown') return recoverDownloadSubmission(deps, existing)
    return existing
  }
  const downloader = await deps.downloadersRepo.getEnabled(input.downloaderId)
  if (!downloader) throw new ResourceNotFoundError('Downloader not found.')
  let targetStorageId: string | null = input.storageId ?? null
  if (downloader.kind === 'airkino_agent') {
    const storage = input.storageId
      ? await deps.storagesRepo?.getEnabled(input.storageId)
      : await deps.storagesRepo?.getDefault()
    if (!storage) throw new ResourceConflictError(AGENT_STORAGE_REQUIRED)
    targetStorageId = storage.id
  } else if (input.storageId) {
    const storage = await deps.storagesRepo?.getEnabled(input.storageId)
    if (!storage) throw new ResourceNotFoundError('Storage not found.')
    targetStorageId = storage.id
  }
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
    targetFolder: downloadTargetFolder(downloader.config.options.targetFolder, resolvedInput.category),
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
  try {
    if (downloader.kind === 'airkino_agent') {
      if (!targetStorageId) throw new ResourceConflictError(AGENT_STORAGE_REQUIRED)
      if (!deps.downloaderHub) {
        throw new ResourceUpstreamError('Downloader hub is not configured.')
      }
      const config = readConfig(env)
      const tokenSecret = config.downloadResourceRefSecret || env.CONNECTOR_CREDENTIALS_SECRET?.trim()
      if (!tokenSecret) throw new Error('DOWNLOAD_RESOURCE_REF_SECRET or CONNECTOR_CREDENTIALS_SECRET is required.')
      const uploadToken = await issueDownloadUploadToken(tokenSecret, {
        downloadId: record.id,
        storageId: targetStorageId,
        downloaderId: downloader.id,
        userId,
      })
      await deps.downloaderHub.assignTask(downloader.id, {
        type: 'task.assign',
        downloadId: record.id,
        storageId: targetStorageId,
        uploadToken,
        uploadBaseUrl: `${config.resourceUrl}/downloads/${record.id}/uploads`,
        resource: {
          sourceType: spec.sourceType,
          uri: spec.uri,
          title: spec.title,
          targetFolder: spec.targetFolder,
        },
        issuedAt: Date.now(),
      })
      return (
        (await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
          status: 'submitted',
          stage: 'downloading',
        })) ?? record
      )
    }
    if (release) {
      const submitted = await submitDownload(deps, { downloaderId: input.downloaderId, ...spec }, record.id)
      const updated =
        (await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
          status: 'submitted',
          externalTaskId: submitted.externalTaskId ?? null,
        })) ?? record
      if (updated.externalTaskId) await deps.downloadReconciliationQueue?.enqueue({ userId, downloadId: updated.id }, 5)
      return updated
    }
    const queued = await submitMusicTrackDownload(
      deps,
      userId,
      track?.id ?? '',
      {
        downloaderId: input.downloaderId,
        quality: DEFAULT_MUSIC_DOWNLOAD_QUALITY,
        force: true,
      },
      record.id,
    )
    return (
      (await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
        status: 'queued',
        legacyDownloadRecordId: queued.downloadRecordId ?? null,
      })) ?? record
    )
  } catch (error) {
    if (
      error instanceof DownloadSubmissionUnknownError ||
      (release && !(error instanceof DownloadSubmissionRejectedError))
    ) {
      const unknown = await markSubmissionUnknown(deps, record, error)
      await deps.downloadReconciliationQueue?.enqueue({ userId, downloadId: record.id }, 30)
      return unknown
    }
    const message = 'The downloader rejected the download submission.'
    await deps.downloadsRepo.update(userId, record.id, record.updatedAt, {
      status: 'failed',
      error: error instanceof Error ? error.message : message,
      completedAt: new Date().toISOString(),
    })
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
  message: DownloadReconciliationMessage,
): Promise<number | null> {
  let current = await deps.downloadsRepo.get(message.userId, message.downloadId)
  if (!current || isTerminal(current.status)) return null
  if (
    !current.externalTaskId &&
    current.resourceKind === 'release' &&
    ['submitting', 'submissionUnknown'].includes(current.status)
  ) {
    current = await recoverDownloadSubmission(deps, current)
    if (!current.externalTaskId) return null
  }
  if (!current.externalTaskId) return null
  const downloader = await deps.downloadersRepo.get(current.downloaderId)
  if (downloader?.kind !== 'zpan') return null
  const gateway = deps.downloadTaskGateways.zpan
  if (!gateway?.get) return null
  const owner = crypto.randomUUID()
  const laneKey = `download-reconciliation:${message.userId}:${current.downloaderId}`
  const acquiredAt = new Date()
  const lease = await deps.dispatchLanesRepo.acquire(
    laneKey,
    owner,
    acquiredAt.toISOString(),
    new Date(acquiredAt.getTime() + 30_000).toISOString(),
  )
  if (!lease.acquired) return 1
  try {
    const snapshot = await gateway.get(
      downloader.config,
      {
        downloaderId: downloader.id,
        downloaderName: downloader.description ?? 'ZPan downloader',
        downloaderKind: downloader.kind,
      },
      current.externalTaskId,
    )
    if (!snapshot) {
      await deps.downloadsRepo.update(message.userId, current.id, current.updatedAt, {
        status: 'failed',
        error: 'The downstream download task no longer exists.',
        completedAt: new Date().toISOString(),
      })
      return null
    }
    const status = snapshot.status
    const terminal = isTerminal(status)
    const updated = await deps.downloadsRepo.update(message.userId, current.id, current.updatedAt, {
      status,
      stage: snapshot.stage ?? null,
      downstreamStatus: snapshot.status,
      downstreamRevision: snapshot.downstreamRevision ?? null,
      downloadedBytes: snapshot.downloadedBytes,
      storageUploadedBytes: snapshot.storageUploadedBytes,
      totalBytes: snapshot.totalBytes,
      downloadBps: snapshot.downloadBps,
      storageUploadBps: snapshot.storageUploadBps,
      resultObjectId: snapshot.outputObjectId ?? null,
      resultName: terminal ? snapshot.name : null,
      resultTargetFolder: terminal ? snapshot.targetFolder : null,
      error: snapshot.errorMessage,
      completedAt: terminal ? new Date().toISOString() : null,
    })
    if (!updated) return 1
    await settleRequestForDownload(deps, updated)
    return terminal ? null : 5
  } finally {
    const releasedAt = new Date().toISOString()
    await deps.dispatchLanesRepo.release(laneKey, owner, releasedAt, releasedAt)
  }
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

async function recoverDownloadSubmission(deps: Deps, record: DownloadRecord): Promise<DownloadRecord> {
  const downloader = await deps.downloadersRepo.getEnabled(record.downloaderId)
  if (!downloader || !deps.downloaderGateways[downloader.kind].supportsIdempotentSubmission) {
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
      const submitted = await submitDownload(deps, { downloaderId: current.downloaderId, ...current.spec }, current.id)
      const updated = await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
        status: 'submitted',
        externalTaskId: submitted.externalTaskId ?? null,
        error: null,
      })
      if (updated?.externalTaskId)
        await deps.downloadReconciliationQueue?.enqueue({ userId: updated.userId, downloadId: updated.id }, 5)
      return updated ?? current
    } catch (error) {
      if (error instanceof DownloadSubmissionRejectedError) {
        return (
          (await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
            status: 'failed',
            error: error.message,
            completedAt: new Date().toISOString(),
          })) ?? current
        )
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
  return setManagedStatus(deps, userId, id, 'paused', {
    suspensionCreatedAt: new Date().toISOString(),
  })
}

export async function resumeDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (!current.suspensionCreatedAt) throw new ResourceNotFoundError('Download suspension not found.')
  return setManagedStatus(deps, userId, id, 'queued', {
    suspensionCreatedAt: null,
  })
}

export async function cancelDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  if (current.cancellationCreatedAt) return current
  const downloader = await deps.downloadersRepo.get(current.downloaderId)
  if (downloader?.kind === 'airkino_agent') {
    await deps.downloaderHub?.cancelTask(downloader.id, current.id, 'Canceled by user.')
    const updated = await deps.downloadsRepo.update(userId, current.id, current.updatedAt, {
      status: 'canceled',
      cancellationCreatedAt: new Date().toISOString(),
      downloadBps: 0,
      storageUploadBps: 0,
    })
    if (!updated) throw new StaleWriteError()
    return updated
  }
  return setManagedStatus(deps, userId, id, 'canceled', {
    cancellationCreatedAt: new Date().toISOString(),
  })
}

export async function deleteDownload(deps: Deps, userId: string, id: string): Promise<void> {
  const current = await ownedDownload(deps, userId, id)
  if (!['completed', 'failed', 'canceled'].includes(current.status)) {
    throw new DownloadNotTerminalError('Only a terminal download can be deleted.')
  }
  const downloader = await deps.downloadersRepo.get(current.downloaderId)
  const gateway = downloader ? deps.downloadTaskGateways[downloader.kind] : undefined
  if (current.externalTaskId && downloader?.kind === 'zpan' && gateway) {
    if (!gateway.delete) throw new DownloadManagementUnsupportedError('Download management is unsupported.')
    await gateway.delete(downloader.config, current.externalTaskId)
  }
  if (!(await deps.downloadsRepo.delete(userId, id, current.updatedAt))) throw new StaleWriteError()
}

async function setManagedStatus(
  deps: Deps,
  userId: string,
  id: string,
  downstreamStatus: 'paused' | 'queued' | 'canceled',
  patch: Partial<DownloadRecord>,
): Promise<DownloadRecord> {
  const current = await ownedDownload(deps, userId, id)
  const { gateway, downloader } = await managedGateway(deps, current)
  if (!gateway.setStatus || !current.externalTaskId)
    throw new DownloadManagementUnsupportedError('Download management is unsupported.')
  let snapshot: DownloadTaskSummary
  try {
    snapshot = await gateway.setStatus(
      downloader.config,
      {
        downloaderId: downloader.id,
        downloaderName: downloader.description ?? 'ZPan downloader',
        downloaderKind: downloader.kind,
      },
      current.externalTaskId,
      downstreamStatus,
    )
  } catch (error) {
    throw new ResourceUpstreamError(error instanceof Error ? error.message : 'Downloader is unavailable.')
  }
  const update = {
    ...patch,
    status: snapshot.status,
    stage: snapshot.stage ?? null,
    downstreamStatus: snapshot.status,
    downstreamRevision: snapshot.downstreamRevision ?? null,
    downloadedBytes: snapshot.downloadedBytes,
    storageUploadedBytes: snapshot.storageUploadedBytes,
    totalBytes: snapshot.totalBytes,
    downloadBps: snapshot.downloadBps,
    storageUploadBps: snapshot.storageUploadBps,
    resultObjectId: snapshot.outputObjectId ?? null,
    resultName: isTerminal(snapshot.status) ? snapshot.name : null,
    resultTargetFolder: isTerminal(snapshot.status) ? snapshot.targetFolder : null,
    error: snapshot.errorMessage,
    completedAt: isTerminal(snapshot.status) ? new Date().toISOString() : null,
  }
  let updated = await deps.downloadsRepo.update(userId, id, current.updatedAt, update)
  if (!updated) {
    const latest = await ownedDownload(deps, userId, id)
    updated = await deps.downloadsRepo.update(userId, id, latest.updatedAt, update)
  }
  if (!updated) throw new StaleWriteError()
  await settleRequestForDownload(deps, updated)
  if (updated.externalTaskId && !isTerminal(updated.status)) {
    await deps.downloadReconciliationQueue?.enqueue({ userId: updated.userId, downloadId: updated.id }, 5)
  }
  return updated
}

async function ownedDownload(deps: Deps, userId: string, id: string): Promise<DownloadRecord> {
  const current = await deps.downloadsRepo.get(userId, id)
  if (!current) throw new ResourceNotFoundError('Download not found.')
  return current
}

async function managedGateway(deps: Deps, record: DownloadRecord) {
  const downloader = await deps.downloadersRepo.get(record.downloaderId)
  if (downloader?.kind !== 'zpan') throw new DownloadManagementUnsupportedError('Download management is unsupported.')
  const gateway = deps.downloadTaskGateways.zpan
  if (!gateway) throw new DownloadManagementUnsupportedError('Download management is unsupported.')
  return { gateway, downloader }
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

function downloadTargetFolder(root: string | undefined, category: string | undefined): string {
  return [root?.replace(/[\\/]+$/, ''), getAirkinoDownloadResourceDirectory(category)].filter(Boolean).join('/')
}
