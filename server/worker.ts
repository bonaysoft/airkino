import { app } from '@server/app'
import { createDeps, resolveRuntimeEnv, storageCredentialsSecret } from '@server/composition'
import { DownloaderHub } from '@server/durable-objects/downloader-hub'
import { LiveHub } from '@server/durable-objects/live-hub'
import type { Env, RawEnv } from '@server/env'
import { isJellyfinPath, jellyfinApp } from '@server/http/jellyfin'
import { continueTrace } from '@server/observability/trace'
import { backfillBookFiles } from '@server/usecases/book-files'
import { reconcileCollections } from '@server/usecases/collections'
import { type ConnectorLoginPollMessage, processConnectorLoginPoll } from '@server/usecases/connector-auth'
import {
  type ConnectorSyncMessage,
  processConnectorSyncJob,
  recoverQueuedConnectorSyncJobs,
  syncEnabledConnectors,
} from '@server/usecases/connectors'
import {
  type DownloadDispatchMessage,
  processDownloadDispatch,
  recoverDownloadDispatches,
} from '@server/usecases/download-dispatch'
import { rerouteQueuedDownloads } from '@server/usecases/download-routing'
import {
  cancelLongPausedDownloads,
  type DownloadReconciliationMessage,
  processDownloadReconciliation,
  recoverDownloadReconciliations,
} from '@server/usecases/downloads'
import { type ImportListSyncMessage, syncDueImportLists, syncImportList } from '@server/usecases/import-lists'
import { probeEnabledIndexers } from '@server/usecases/indexers'
import { syncLicense } from '@server/usecases/license'
import { backfillMediaFiles } from '@server/usecases/media-files'
import { backfillMediaServerCatalog } from '@server/usecases/media-server'
import { purgeRemovedMembers } from '@server/usecases/members'
import { refreshLibraryMetadata } from '@server/usecases/metadata'
import { backfillMusicFiles } from '@server/usecases/music-files'
import { matchMusicTracks } from '@server/usecases/music-matching'
import {
  checkInstanceHealth,
  deliverDueNotifications,
  deliverNotification,
  type NotificationDeliveryMessage,
} from '@server/usecases/notifications'
import { fulfilDueRequests, fulfilRequest, type RequestFulfilmentMessage } from '@server/usecases/request-fulfilment'
import { processStorageScan, recoverStorageScans, type StorageScanMessage } from '@server/usecases/storage-scans'
import { searchSubtitles } from '@server/usecases/subtitles'
import { refreshZpanSessions } from '@server/usecases/zpan-authorization'

export { DownloaderHub, LiveHub }

type QueueMessage =
  | DownloadDispatchMessage
  | ConnectorSyncMessage
  | DownloadReconciliationMessage
  | ConnectorLoginPollMessage
  | StorageScanMessage
  | RequestFulfilmentMessage
  | NotificationDeliveryMessage
  | ImportListSyncMessage

/** The frequent cron: indexer health probes and due request searches (wrangler.toml). */
export const FREQUENT_CRON = '*/30 * * * *'

export default {
  async fetch(request: Request, env: RawEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    if (
      url.pathname === '/api' ||
      url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/auth/') ||
      url.pathname.startsWith('/stremio/')
    ) {
      return app.fetch(request, await resolveRuntimeEnv(env, url.origin), ctx)
    }
    if (isJellyfinPath(url.pathname)) return jellyfinApp.fetch(request, await resolveRuntimeEnv(env, url.origin), ctx)

    return env.ASSETS.fetch(request)
  },
  async scheduled(controller: ScheduledController, rawEnv: RawEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      resolveBackgroundEnv(rawEnv).then((env) => {
        if (!env) return
        return controller.cron === FREQUENT_CRON ? runFrequent(env) : runScheduled(env)
      }),
    )
  },
  async queue(batch: MessageBatch<QueueMessage>, rawEnv: RawEnv): Promise<void> {
    const env = await resolveBackgroundEnv(rawEnv)
    if (!env) {
      batch.retryAll({ delaySeconds: 300 })
      return
    }
    for (const message of batch.messages) {
      const trace = continueTrace(message.body)
      const tracedDeps = createDeps(env, trace)
      if ('type' in message.body && message.body.type === 'connector_login_poll') {
        const delay = await processConnectorLoginPoll(tracedDeps, env, message.body)
        if (delay)
          await tracedDeps.connectorLoginQueue.enqueue(
            { userId: message.body.userId, attemptId: message.body.attemptId },
            delay,
          )
        message.ack()
        continue
      }
      if ('type' in message.body && message.body.type === 'notification_delivery') {
        try {
          await deliverNotification(tracedDeps, message.body.deliveryId)
          message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'notification.delivery.failed',
              deliveryId: message.body.deliveryId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 300 })
        }
        continue
      }
      if ('type' in message.body && message.body.type === 'request_fulfilment') {
        try {
          await fulfilRequest(tracedDeps, env, message.body.requestId)
          message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'request.fulfilment.failed',
              requestId: message.body.requestId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              message: error instanceof Error ? error.message : String(error),
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 300 })
        }
        continue
      }
      if ('type' in message.body && message.body.type === 'import_list_sync') {
        try {
          // A long Letterboxd list is looked up over several runs.
          const more = await syncImportList(tracedDeps, env, message.body.userId, message.body.listId)
          if (more)
            await tracedDeps.importListSyncQueue.enqueue(
              { userId: message.body.userId, listId: message.body.listId },
              5,
            )
          message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'import_list.sync.failed',
              listId: message.body.listId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 300 })
        }
        continue
      }
      if ('type' in message.body && message.body.type === 'storage_scan') {
        try {
          const more = await processStorageScan(tracedDeps, storageCredentialsSecret(env), message.body.scanId)
          if (more) await tracedDeps.storageScanQueue.enqueue({ scanId: message.body.scanId })
          // A finished scan can bring whole film series at once.
          else await runCollectionRebuild(tracedDeps, { onlyWhenChanged: true })
          message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'storage.scan.failed',
              scanId: message.body.scanId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 60 })
        }
        continue
      }
      if (isDownloadReconciliationMessage(message.body)) {
        try {
          const delaySeconds = await processDownloadReconciliation(tracedDeps, env, message.body)
          if (delaySeconds) {
            await tracedDeps.downloadReconciliationQueue?.enqueue(
              { userId: message.body.userId, downloadId: message.body.downloadId },
              delaySeconds,
            )
          }
          message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'download.reconciliation.failed',
              downloadId: message.body.downloadId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 60 })
        }
        continue
      }
      if (isConnectorSyncMessage(message.body)) {
        try {
          const retryAfterSeconds = await processConnectorSyncJob(tracedDeps, env, message.body)
          if (retryAfterSeconds) message.retry({ delaySeconds: retryAfterSeconds })
          else message.ack()
        } catch (error) {
          console.error(
            JSON.stringify({
              event: 'connector.sync.job.failed',
              jobId: message.body.jobId,
              errorClass: error instanceof Error ? error.name : 'UnknownError',
              traceId: trace.traceId,
              spanId: trace.spanId,
            }),
          )
          message.retry({ delaySeconds: 60 })
        }
        continue
      }
      try {
        const result = await processDownloadDispatch(tracedDeps, env, message.body)
        if (result.retryAfterSeconds) message.retry({ delaySeconds: result.retryAfterSeconds })
        else message.ack()
      } catch (error) {
        console.error(
          JSON.stringify({
            event: 'download.dispatch.failed',
            laneKey: message.body.laneKey,
            message: error instanceof Error ? error.message : 'Download dispatch failed.',
            traceId: trace.traceId,
            spanId: trace.spanId,
          }),
        )
        message.retry({ delaySeconds: 60 })
      }
    }
  },
}

/**
 * The environment for work no request started. Until the site origin is known (no variable, no
 * Admin › Site setting and no request yet) there is nothing to do, so the work waits.
 */
async function resolveBackgroundEnv(rawEnv: RawEnv): Promise<Env | undefined> {
  const env = await resolveRuntimeEnv(rawEnv)
  if (env.PUBLIC_APP_ORIGIN) return env
  console.warn(JSON.stringify({ event: 'instance.origin.unknown' }))
  return undefined
}

async function runScheduled(env: Env): Promise<void> {
  const deps = createDeps(env)
  await purgeRemovedMembers(deps, Date.now())
  await recoverQueuedConnectorSyncJobs(deps)
  await syncEnabledConnectors(deps, env)
  await syncDueImportLists(deps).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: 'import_list.schedule.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  })
  await recoverDownloadDispatches(deps)
  await recoverDownloadReconciliations(deps)
  await deps.torrentSnapshotsRepo.deleteExpired(new Date().toISOString(), 1_000)
  await backfillMediaFiles(deps)
  await backfillMusicFiles(deps)
  await backfillBookFiles(deps)
  await backfillMediaServerCatalog(deps, storageCredentialsSecret(env))
  await recoverStorageScans(deps)
  await refreshZpanSessions(deps, storageCredentialsSecret(env))
  await refreshLibraryMetadata(deps, storageCredentialsSecret(env)).catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: 'metadata.refresh.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  })
  await runCollectionRebuild(deps, { onlyWhenChanged: false })
  await runLicenseSync(env, deps)
}

/**
 * Every 30 minutes: probe the indexers, search the requests whose next search is due, rebuild
 * the collections when the library changed, look for subtitles for newly indexed videos and
 * those whose next subtitle search is due, check the instance's health for notifications, and
 * send notifications their queue message left behind.
 */
async function runFrequent(env: Env): Promise<void> {
  const deps = createDeps(env)
  for (const [event, task] of [
    ['indexer.probe.failed', () => probeEnabledIndexers(deps)],
    ['request.due.failed', () => fulfilDueRequests(deps, env)],
    ['collections.rebuild.failed', () => reconcileCollections(deps, { onlyWhenChanged: true })],
    ['subtitles.run.failed', () => searchSubtitles(deps, storageCredentialsSecret(env))],
    ['notification.health.failed', () => checkInstanceHealth(deps, storageCredentialsSecret(env))],
    ['notification.due.failed', () => deliverDueNotifications(deps)],
    ['download.pause_limit.failed', () => cancelLongPausedDownloads(deps, env)],
    ['download.reroute.failed', () => rerouteQueuedDownloads(deps, env)],
    ['music.match.failed', () => matchMusicTracks(deps)],
  ] as const) {
    try {
      await task()
    } catch (error) {
      console.error(
        JSON.stringify({
          event,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
          message: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }
}

/**
 * Rebuilds TMDB film series and smart collections every six hours, so "Recently added" moves on
 * even when nothing new arrives.
 */
async function runCollectionRebuild(
  deps: ReturnType<typeof createDeps>,
  options: { onlyWhenChanged: boolean },
): Promise<void> {
  try {
    await reconcileCollections(deps, options)
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'collections.rebuild.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }
}

/** Syncs the license last, so an unreachable cloud never holds up the other scheduled work. */
async function runLicenseSync(env: Env, deps: ReturnType<typeof createDeps>): Promise<void> {
  try {
    const license = await syncLicense(deps, storageCredentialsSecret(env))
    console.log(
      JSON.stringify({
        event: 'license.sync.completed',
        edition: license.license?.edition,
      }),
    )
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'license.sync.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        message: error instanceof Error ? error.message : String(error),
      }),
    )
  }
}

function isConnectorSyncMessage(message: QueueMessage): message is ConnectorSyncMessage {
  return 'type' in message && message.type === 'connector_sync'
}

function isDownloadReconciliationMessage(message: QueueMessage): message is DownloadReconciliationMessage {
  return 'type' in message && message.type === 'download_reconciliation'
}
