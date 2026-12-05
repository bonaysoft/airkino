import { app } from '@server/app'
import { backgroundTaskAction } from '@server/background-task-actions'
import { createDeps, resolveRuntimeEnv, storageCredentialsSecret } from '@server/composition'
import { DownloaderHub } from '@server/durable-objects/downloader-hub'
import { LiveHub } from '@server/durable-objects/live-hub'
import type { Env, RawEnv } from '@server/env'
import { isJellyfinPath, jellyfinApp, jellyfinWebResponse } from '@server/http/jellyfin'
import { continueTrace } from '@server/observability/trace'
import {
  type BackgroundTaskMessage,
  FREQUENT_CRON,
  runCronTasks,
  runManualTask,
} from '@server/usecases/background-tasks'
import { reconcileCollections } from '@server/usecases/collections'
import { type ConnectorLoginPollMessage, processConnectorLoginPoll } from '@server/usecases/connector-auth'
import { type ConnectorSyncMessage, processConnectorSyncJob } from '@server/usecases/connectors'
import { type DownloadReconciliationMessage, processDownloadReconciliation } from '@server/usecases/downloads'
import { type ImportListSyncMessage, syncImportList } from '@server/usecases/import-lists'
import { metadataCooldownGate, metadataCooldownUntil, noteMetadataBusy } from '@server/usecases/metadata-cooldown'
import { refreshMusicChartSnapshots } from '@server/usecases/music-charts'
import { deliverNotification, type NotificationDeliveryMessage } from '@server/usecases/notifications'
import { fulfilRequest, type RequestFulfilmentMessage } from '@server/usecases/request-fulfilment'
import { processStorageScan, type StorageScanMessage } from '@server/usecases/storage-scans'

export { DownloaderHub, LiveHub }

type QueueMessage =
  | ConnectorSyncMessage
  | DownloadReconciliationMessage
  | ConnectorLoginPollMessage
  | StorageScanMessage
  | RequestFulfilmentMessage
  | NotificationDeliveryMessage
  | ImportListSyncMessage
  | BackgroundTaskMessage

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
    if (isJellyfinPath(url.pathname)) {
      const web = jellyfinWebResponse(request)
      if (web) return web
      return jellyfinApp.fetch(request, await resolveRuntimeEnv(env, url.origin), ctx)
    }

    return env.ASSETS.fetch(request)
  },
  async scheduled(controller: ScheduledController, rawEnv: RawEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      resolveBackgroundEnv(rawEnv).then((env) => {
        if (!env) return
        const deps = createDeps(env)
        const frequent = controller.cron === FREQUENT_CRON
        return Promise.all([
          runCronTasks(
            deps.backgroundTasksRepo,
            backgroundTaskAction(env),
            metadataCooldownGate(deps),
            frequent ? 'frequent' : 'maintenance',
          ),
          frequent ? refreshMusicChartSnapshots(deps) : undefined,
        ])
      }),
    )
  },
  async queue(batch: MessageBatch<QueueMessage>, rawEnv: RawEnv, ctx?: ExecutionContext): Promise<void> {
    const env = await resolveBackgroundEnv(rawEnv)
    if (!env) {
      batch.retryAll({ delaySeconds: 300 })
      return
    }
    for (const message of batch.messages) {
      const trace = continueTrace(message.body)
      const tracedDeps = createDeps(env, trace, ctx && ((work) => ctx.waitUntil(work())))
      if (readsMetadata(message.body) && (await deferWhileMetadataBusy(env, tracedDeps, message))) continue
      if ('type' in message.body && message.body.type === 'background_task') {
        await runManualTask(
          tracedDeps.backgroundTasksRepo,
          backgroundTaskAction(env),
          metadataCooldownGate(tracedDeps),
          message.body,
          trace,
        )
        message.ack()
        continue
      }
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
          if (await deferWhileMetadataBusy(env, tracedDeps, message, error)) continue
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
          if (await deferWhileMetadataBusy(env, tracedDeps, message, error)) continue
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
          else {
            try {
              await reconcileCollections(tracedDeps, { onlyWhenChanged: true })
            } catch (error) {
              console.error(
                JSON.stringify({
                  event: 'collections.rebuild.failed',
                  errorClass: error instanceof Error ? error.name : 'UnknownError',
                  traceId: trace.traceId,
                  spanId: trace.spanId,
                }),
              )
            }
          }
          message.ack()
        } catch (error) {
          if (await deferWhileMetadataBusy(env, tracedDeps, message, error)) continue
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
          if (await deferWhileMetadataBusy(env, tracedDeps, message, error)) continue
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
      // A wake-up of a music download lane, which ADR 0016 removed, has nothing left to do.
      message.ack()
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

// The messages whose work reads AirMeta.
const METADATA_MESSAGES = new Set<string>(['request_fulfilment', 'import_list_sync', 'storage_scan', 'connector_sync'])

function readsMetadata(message: QueueMessage) {
  return 'type' in message && METADATA_MESSAGES.has(message.type)
}

/**
 * While AirMeta cools down (or when `error` is it saying it is busy), sends the message again for
 * when the cooldown ends and acks this delivery, so the wait spends none of the queue's retries.
 */
async function deferWhileMetadataBusy(
  env: Env,
  deps: ReturnType<typeof createDeps>,
  message: Message<QueueMessage>,
  error?: unknown,
): Promise<boolean> {
  const now = Date.now()
  let delaySeconds = 60
  try {
    if (error !== undefined && !(await noteMetadataBusy(deps, error, now))) return false
    const until = await metadataCooldownUntil(deps, now)
    if (until === null) return false
    delaySeconds = Math.min(43_200, Math.ceil((until - now) / 1000))
    await env.MEDIA_DOWNLOAD_DISPATCH.send(message.body, { delaySeconds })
    message.ack()
  } catch (deferError) {
    console.warn(
      JSON.stringify({
        event: 'metadata.queue.defer_failed',
        messageId: message.id,
        errorClass: deferError instanceof Error ? deferError.name : 'UnknownError',
      }),
    )
    message.retry({ delaySeconds })
  }
  return true
}

function isConnectorSyncMessage(message: QueueMessage): message is ConnectorSyncMessage {
  return 'type' in message && message.type === 'connector_sync'
}

function isDownloadReconciliationMessage(message: QueueMessage): message is DownloadReconciliationMessage {
  return 'type' in message && message.type === 'download_reconciliation'
}
