import { readConfig } from '@server/config'
import { decryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { issueDownloadUploadToken } from '@server/security/download-upload-token'
import { HOSTED_DOWNLOAD_SERVICE, HOSTED_DOWNLOADER_KIND } from '@shared/types'
import type { Deps } from './deps'
import {
  type AgentTaskAssignment,
  type DownloaderRecord,
  type DownloadRecord,
  type DownloadStatus,
  DownloadSubmissionRejectedError,
  type HostedTaskRef,
  type InstanceKey,
} from './ports'
import { ResourceConflictError, ResourceUpstreamError } from './resource-errors'

/**
 * Starts a download on its downloader. A node downloader's hub is sent the task at once; a
 * hosted download is submitted to the cloud's queue instead, and waits there until the cloud
 * starts it and a hosted node claims it (ADR 0014). Returns the download as it now stands.
 */
export async function startDownloadTask(
  deps: Deps,
  env: Env,
  record: DownloadRecord,
  options: { stream?: { fileIdx: number }; downloader?: DownloaderRecord } = {},
): Promise<DownloadRecord> {
  const { stream } = options
  const downloader = options.downloader ?? (await deps.downloadersRepo.get(record.downloaderId))
  if (downloader?.kind === HOSTED_DOWNLOADER_KIND) {
    // The node that claims it later starts with the streamed file's beginning.
    const current = stream
      ? ((await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
          spec: { ...record.spec, stream },
        })) ?? record)
      : record
    return submitHostedDownload(deps, env, downloader, current)
  }
  await dispatchToHub(deps, env, record, stream)
  return (
    (await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
      status: 'submitted',
      stage: 'downloading',
      error: null,
    })) ?? record
  )
}

/** Sends the download to its node downloader's hub as a task.assign with a task-scoped upload token. */
export async function dispatchToHub(
  deps: Deps,
  env: Env,
  record: DownloadRecord,
  stream?: { fileIdx: number },
): Promise<void> {
  if (!deps.downloaderHub) throw new ResourceUpstreamError('Downloader hub is not configured.')
  await deps.downloaderHub.assignTask(record.downloaderId, await taskAssignment(env, record, stream))
}

/** The task.assign a node starts the download with. */
async function taskAssignment(
  env: Env,
  record: DownloadRecord,
  stream: { fileIdx: number } | undefined,
): Promise<AgentTaskAssignment> {
  if (!record.storageId) throw new ResourceConflictError('An enabled storage is required for airkino_agent downloads.')
  const config = readConfig(env)
  const uploadToken = await issueDownloadUploadToken(env.downloadResourceRefSecret, {
    downloadId: record.id,
    storageId: record.storageId,
    downloaderId: record.downloaderId,
    userId: record.userId,
  })
  return {
    type: 'task.assign',
    downloadId: record.id,
    storageId: record.storageId,
    uploadToken,
    manifestUrl: `${config.resourceUrl}/downloads/${record.id}/manifest`,
    uploadBaseUrl: `${config.resourceUrl}/downloads/${record.id}/uploads`,
    resource: {
      sourceType: record.spec.sourceType,
      uri: record.spec.uri,
      title: record.spec.title,
    },
    ...(stream ? { stream } : {}),
    issuedAt: Date.now(),
  }
}

/**
 * Submits a hosted download to the cloud's queue by its ids. It shows as queued, with the
 * cloud's reason, until a node claims it; a task the cloud is starting already waits only for
 * the claim. A claim that landed meanwhile is kept.
 */
export async function submitHostedDownload(
  deps: Deps,
  env: Env,
  downloader: DownloaderRecord,
  record: DownloadRecord,
): Promise<DownloadRecord> {
  const { key, task } = await hostedTask(deps, env, downloader, record.id)
  const state = await deps.licensing.cloud.submitTask(key, task)
  const updated = await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
    status: state.status === 'queued' ? 'queued' : 'submitted',
    stage: null,
    queueReason: state.status === 'queued' ? (state.reason ?? null) : null,
    downloaderNodeId: null,
    error: null,
  })
  return updated ?? (await deps.downloadsRepo.get(record.userId, record.id)) ?? record
}

/**
 * Queues a paused hosted download again through the cloud, pinned to the node that holds its
 * data (ADR 0014 decision 8). It waits there like any other task; the node's claim is answered
 * with a fresh task.assign, which it continues from the data it kept.
 */
export async function resumeHostedDownload(
  deps: Deps,
  env: Env,
  downloader: DownloaderRecord,
  record: DownloadRecord,
): Promise<DownloadRecord> {
  const { key, task } = await hostedTask(deps, env, downloader, record.id)
  const state = await deps.licensing.cloud.resumeTask(key, task)
  // A claim that landed meanwhile has already resumed it.
  const updated = await deps.downloadsRepo.update(record.userId, record.id, record.updatedAt, {
    status: state.status === 'queued' ? 'queued' : 'submitted',
    stage: null,
    queueReason: state.status === 'queued' ? (state.reason ?? null) : null,
    suspensionCreatedAt: null,
    error: null,
  })
  return updated ?? (await deps.downloadsRepo.get(record.userId, record.id)) ?? record
}

/** Withdraws a hosted download still waiting in the cloud's queue; best effort, as the download ends anyway. */
export async function withdrawHostedDownload(deps: Deps, env: Env, record: DownloadRecord): Promise<void> {
  const downloader = await deps.downloadersRepo.get(record.downloaderId)
  if (downloader?.kind !== HOSTED_DOWNLOADER_KIND || record.downloaderNodeId) return
  try {
    const { key, task } = await hostedTask(deps, env, downloader, record.id)
    await deps.licensing.cloud.withdrawTask(key, task)
  } catch (error) {
    console.warn('Could not withdraw the hosted task', error)
  }
}

/** Statuses of a hosted download that waits for a node to claim it. */
const CLAIMABLE_STATUSES: readonly DownloadStatus[] = ['submitting', 'submissionUnknown', 'queued', 'submitted']

/** Why a claim is refused: the node is not one of the hosted downloader's, or the download no longer waits for it. */
export type HostedClaimRefusal = 'not-hosted-node' | 'not-waiting'

export type HostedClaimAnswer =
  | AgentTaskAssignment
  | { type: 'task.refused'; downloadId: string; reason: HostedClaimRefusal }

/**
 * Answers a node's claim of a download the cloud started (ADR 0014): a task.assign when the
 * download is still routed to this hosted downloader and waiting, and task.refused otherwise. The
 * claiming node becomes the download's node. A paused download is claimed only by the node that
 * holds its data, which continues from it; the assign carries a fresh upload token, since the one
 * the node started with may have expired during the pause.
 */
export async function claimHostedTask(
  deps: Deps,
  env: Env,
  claim: { downloaderId: string; nodeId: string | null; downloadId: string },
): Promise<HostedClaimAnswer> {
  const refused = (reason: HostedClaimRefusal) => ({
    type: 'task.refused' as const,
    downloadId: claim.downloadId,
    reason,
  })
  const downloader = await deps.downloadersRepo.getEnabled(claim.downloaderId)
  if (
    downloader?.kind !== HOSTED_DOWNLOADER_KIND ||
    !claim.nodeId ||
    !downloader.nodes.some((node) => node.id === claim.nodeId)
  ) {
    return refused('not-hosted-node')
  }
  // A claim races the submission's own write; a stale write reads the download again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await deps.downloadsRepo.getAssigned(downloader.id, claim.downloadId)
    if (!current) return refused('not-waiting')
    if (current.status === 'paused') {
      if (current.downloaderNodeId !== claim.nodeId) return refused('not-waiting')
      const resumed = await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
        status: 'resuming',
        queueReason: null,
        suspensionCreatedAt: null,
        error: null,
      })
      if (resumed) return taskAssignment(env, resumed, resumed.spec.stream)
      continue
    }
    if (!CLAIMABLE_STATUSES.includes(current.status)) return refused('not-waiting')
    if (current.downloaderNodeId && current.downloaderNodeId !== claim.nodeId) return refused('not-waiting')
    const claimed = await deps.downloadsRepo.update(current.userId, current.id, current.updatedAt, {
      status: 'submitted',
      stage: 'downloading',
      queueReason: null,
      downloaderNodeId: claim.nodeId,
      error: null,
    })
    if (claimed) return taskAssignment(env, claimed, claimed.spec.stream)
  }
  return refused('not-waiting')
}

/** Statuses of a hosted download that runs on its node. */
const ON_NODE_STATUSES: readonly DownloadStatus[] = ['submitted', 'running']

/**
 * Submits the hosted downloads a node ran to the cloud again once its session is gone, so
 * another node can take them (ADR 0014). A paused one stays pinned to the node's data.
 */
export async function requeueNodeDownloads(
  deps: Deps,
  env: Env,
  node: { downloaderId: string; nodeId: string },
): Promise<void> {
  const downloader = await deps.downloadersRepo.getEnabled(node.downloaderId)
  if (downloader?.kind !== HOSTED_DOWNLOADER_KIND) return
  for (const download of await deps.downloadsRepo.listOnNode(node.nodeId, ON_NODE_STATUSES)) {
    const released = await deps.downloadsRepo.update(download.userId, download.id, download.updatedAt, {
      status: 'submitting',
      stage: null,
      downloaderNodeId: null,
      downloadBps: 0,
      storageUploadBps: 0,
    })
    if (!released) continue
    try {
      await submitHostedDownload(deps, env, downloader, released)
    } catch (error) {
      // The reconciliation submits it again later.
      await deps.downloadsRepo.update(released.userId, released.id, released.updatedAt, {
        status: 'submissionUnknown',
        error: error instanceof Error ? error.message : 'The cloud did not take the task.',
      })
      await deps.downloadReconciliationQueue?.enqueue({ userId: released.userId, downloadId: released.id }, 60)
    }
  }
}

/** The instance key and the cloud's reference for a hosted download. */
async function hostedTask(
  deps: Deps,
  env: Env,
  downloader: DownloaderRecord,
  downloadId: string,
): Promise<{ key: InstanceKey; task: HostedTaskRef }> {
  const registration = await deps.instanceRegistrationsRepo.get()
  const service = registration?.services.find((item) => item.key === HOSTED_DOWNLOAD_SERVICE)
  const attachmentId = downloader.attachment?.attachmentId
  if (!registration || !service || !attachmentId) {
    throw new DownloadSubmissionRejectedError('Hosted download is not attached to the cloud.')
  }
  const key: InstanceKey = {
    privateJwk: (await decryptConnectorPayload(
      env.connectorCredentialsSecret,
      registration.privateKeyEncrypted,
    )) as JsonWebKey,
    thumbprint: registration.keyThumbprint,
  }
  return { key, task: { serviceEndpoint: service.endpoint, attachmentId, downloadId } }
}
