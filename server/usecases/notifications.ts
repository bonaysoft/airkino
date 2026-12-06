import {
  HEALTH_FAILURE_THRESHOLD,
  type NotificationPayload,
  notify,
  STORAGE_NEARLY_FULL_RATIO,
} from '@server/modules/notifications'
import type { Deps } from './deps'
import type { DownloadRecord, FailureStreaks, RequestRecord } from './ports'
import { storageUsage } from './storage-usage'

// ─── Health ────────────────────────────────────────────────────────────────

/**
 * Checks the download nodes, storages and indexers, and tells the administrators about one that
 * failed three checks in a row; it is told once, until it recovers. Each keeps its run of failed
 * checks on its own row. Runs with the frequent cron, after the indexer probes.
 */
export async function checkInstanceHealth(deps: Deps, credentialsSecret: string, now = Date.now()): Promise<void> {
  if (!deps.notificationsRepo) return
  const checks: HealthCheck[] = []

  for (const indexer of await deps.indexersRepo.listEnabled()) {
    checks.push({
      streaks: deps.indexersRepo,
      id: indexer.id,
      ok: indexer.healthStatus !== 'offline',
      subject: { kind: 'indexer', name: indexer.description?.trim() || indexer.kind },
    })
  }
  const hub = deps.downloaderHub
  if (hub) {
    for (const downloader of await deps.downloadersRepo.listEnabled()) {
      // Only a node that joined can go offline; a hosted or never-joined one is not watched.
      if (!downloader.node?.lastSeenAt || downloader.attachment) continue
      const online = await hub
        .getStatus(downloader.id)
        .then((status) => status.online)
        .catch(() => false)
      checks.push({
        streaks: deps.downloadersRepo,
        id: downloader.id,
        ok: online,
        subject: { kind: 'node', name: downloader.description?.trim() || downloader.node.nodeName || downloader.id },
      })
    }
  }
  const storagesRepo = deps.storagesRepo
  if (storagesRepo) {
    const [usage, storages] = await Promise.all([storageUsage(deps, credentialsSecret), storagesRepo.listEnabled()])
    for (const report of usage.storages) {
      if (!report.totalBytes || report.usedBytes === null) continue
      const ratio = report.usedBytes / report.totalBytes
      const name = storages.find((storage) => storage.id === report.storageId)?.name ?? report.storageId
      checks.push({
        streaks: storagesRepo,
        id: report.storageId,
        ok: ratio < STORAGE_NEARLY_FULL_RATIO,
        subject: { kind: 'storage', name, percent: Math.round(ratio * 100) },
      })
    }
  }

  for (const check of checks) {
    const streak = await check.streaks.recordHealthCheck(check.id, check.ok)
    if (check.ok || !streak || streak.alerted || streak.failures < HEALTH_FAILURE_THRESHOLD) continue
    await notify(deps, { event: 'health', payload: { subject: check.subject } }, now)
    await check.streaks.markFailureAlerted(check.id)
  }
}

/** One check of a node, storage or indexer, and the row that keeps its run of failures. */
interface HealthCheck {
  streaks: FailureStreaks
  id: string
  ok: boolean
  subject: NotificationPayload['subject']
}

// ─── What happened ─────────────────────────────────────────────────────────

function requestPayload(request: RequestRecord): NotificationPayload {
  return { title: request.display.title, year: request.display.year, seasonNumber: request.seasonNumber }
}

/** A request waits for approval, was declined, or could not be fetched automatically. */
export async function notifyRequest(
  deps: Deps,
  event: 'request-pending' | 'request-rejected' | 'fulfilment-failed',
  request: RequestRecord,
): Promise<void> {
  await notify(deps, {
    event,
    requesterId: request.requestedByUserId,
    payload: {
      ...requestPayload(request),
      requester: request.requesterName,
      reason: event === 'request-rejected' ? request.rejectionReason : undefined,
    },
  })
}

/** A request is complete: everything it asked for is in the library. */
export async function notifyRequestCompleted(deps: Deps, request: RequestRecord): Promise<void> {
  await notify(deps, {
    event: 'request-completed',
    requesterId: request.requestedByUserId,
    payload: requestPayload(request),
  })
}

/**
 * A download finished: each request it completed is ready. An episode of a season request is a
 * new episode; those of one season within the hour go out as one message.
 */
export async function notifyDownloadCompleted(
  deps: Deps,
  download: Pick<DownloadRecord, 'id' | 'idempotencyKey'>,
  completedRequestIds: readonly string[],
): Promise<void> {
  if (!deps.notificationsRepo) return
  for (const id of completedRequestIds) {
    const request = await deps.requestsRepo.get(id)
    if (request) await notifyRequestCompleted(deps, request)
  }
  if (completedRequestIds.length > 0) return
  const episode = /^request:([^:]+):.*:e(\d+)$/.exec(download.idempotencyKey)
  if (!episode) return
  const request = await deps.requestsRepo.get(episode[1] as string)
  if (!request) return
  await notify(deps, {
    event: 'new-episode',
    requesterId: request.requestedByUserId,
    groupKey: `new-episode:${request.id}`,
    payload: { ...requestPayload(request), episodes: [Number(episode[2])] },
  })
}

/** A download failed: the administrators, and the member whose request it fulfils. */
export async function notifyDownloadFailed(
  deps: Deps,
  download: Pick<DownloadRecord, 'id' | 'idempotencyKey' | 'error' | 'spec' | 'resultName'>,
): Promise<void> {
  if (!deps.notificationsRepo) return
  try {
    const [linked] = await deps.requestsRepo.listByDownloads([download.id])
    const fromKey = /^request:([^:]+):/.exec(download.idempotencyKey)?.[1]
    const request = linked ?? (fromKey ? await deps.requestsRepo.get(fromKey) : null)
    await notify(deps, {
      event: 'download-failed',
      requesterId: request?.requestedByUserId ?? null,
      payload: {
        ...(request ? requestPayload(request) : { title: download.spec.title ?? download.resultName ?? download.id }),
        reason: download.error,
      },
    })
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'notification.enqueue.failed',
        notification: 'download-failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
  }
}

/** A storage scan finished with files it could not identify. */
export async function notifyScanUnidentified(deps: Deps, count: number, path: string): Promise<void> {
  if (count <= 0) return
  await notify(deps, { event: 'scan-unidentified', payload: { count, path } })
}
