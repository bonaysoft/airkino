import { backgroundTaskHandler, eventDeliveryHandler } from '@server/modules/platform'
import { runConnectorSyncJob, runImportListSyncJob } from '@server/modules/subscriptions'
import { backgroundTaskAction } from './background-task-actions'
import { type AppDeps, eventSubscribers, storageCredentialsSecret } from './composition'
import type { Env } from './env'
import { runStorageScanJob } from './modules/library'
import { metadataCooldownGate, whileMetadataIdle } from './modules/metadata'
import type { JobHandlers } from './modules/platform'
import { reconcileCollections } from './modules/shelf'
import type { TraceContext } from './observability/trace'

/**
 * What runs a job of each kind. The kinds that read AirMeta wait out its cooldown; a background
 * task skips only its steps that read it.
 */
export function jobHandlers(env: Env, deps: AppDeps, trace?: TraceContext): JobHandlers {
  const cooldown = metadataCooldownGate(deps)
  return {
    background_task: backgroundTaskHandler(backgroundTaskAction(env), cooldown, trace, deps.events),
    // A member's connector sync names its connector; a due or asked-for list or account, its subscription.
    subscription_check: whileMetadataIdle(cooldown, (job) =>
      'connectorId' in (job.payload as object)
        ? runConnectorSyncJob(deps, env, job)
        : runImportListSyncJob(deps, env, job),
    ),
    storage_scan: whileMetadataIdle(cooldown, async (job) => {
      const outcome = await runStorageScanJob(deps, storageCredentialsSecret(env), job)
      // A finished scan can bring whole film series at once.
      if (outcome.status === 'succeeded') await rebuildCollections(deps, trace)
      return outcome
    }),
    // An event's subscriber that failed in the request that published the event, run again.
    // One that reads AirMeta waits out its cooldown, without using up an attempt.
    event_delivery: eventDeliveryHandler(
      eventSubscribers(deps, () => storageCredentialsSecret(env)),
      cooldown,
    ),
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
