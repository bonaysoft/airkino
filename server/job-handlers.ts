import { backgroundTaskHandler, eventDeliveryHandler, recordedJobHandler } from '@server/modules/platform'
import { runConnectorSyncJob, runImportListSyncJob } from '@server/modules/subscriptions'
import { backgroundTaskAction } from './background-task-actions'
import { type AppDeps, eventSubscribers, storageCredentialsSecret } from './composition'
import type { Env } from './env'
import { runStorageScanJob } from './modules/library'
import { metadataCooldownGate, whileMetadataIdle } from './modules/metadata'
import type { JobHandlers } from './modules/platform'
import { reconcileCollections } from './modules/shelf'
import type { TraceContext } from './observability/trace'

export function jobHandlers(env: Env, deps: AppDeps, trace?: TraceContext): JobHandlers {
  const cooldown = metadataCooldownGate(deps)
  return {
    background_task: backgroundTaskHandler(backgroundTaskAction(env), cooldown, trace, deps.events),
    subscription_check: whileMetadataIdle(cooldown, (job) =>
      'connectorId' in (job.payload as object)
        ? runConnectorSyncJob(deps, env, job)
        : runImportListSyncJob(deps, env, job),
    ),
    storage_scan: whileMetadataIdle(cooldown, async (job) => {
      const outcome = await runStorageScanJob(deps, storageCredentialsSecret(env), job)
      if (outcome.status === 'succeeded') await rebuildCollections(deps, trace)
      return outcome
    }),
    event_delivery: eventDeliveryHandler(
      eventSubscribers(deps, () => storageCredentialsSecret(env)),
      cooldown,
    ),
    notification_test: recordedJobHandler,
    license_sync: recordedJobHandler,
    license_claim: recordedJobHandler,
  }
}

async function rebuildCollections(deps: AppDeps, trace: TraceContext | undefined) {
  try {
    await reconcileCollections(deps, { onlyWhenChanged: true })
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'collections.rebuild.failed',
        errorClass: error instanceof Error ? error.name : 'UnknownError',
        traceId: trace?.traceId,
        spanId: trace?.spanId,
      }),
    )
  }
}
