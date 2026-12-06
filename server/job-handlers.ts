import { backgroundTaskAction } from './background-task-actions'
import { storageCredentialsSecret } from './composition'
import type { Env } from './env'
import { metadataCooldownGate, whileMetadataIdle } from './modules/metadata'
import type { JobHandlers } from './modules/platform'
import type { TraceContext } from './observability/trace'
import { backgroundTaskHandler } from './usecases/background-tasks'
import { reconcileCollections } from './usecases/collections'
import { runConnectorSyncJob } from './usecases/connectors'
import type { Deps } from './usecases/deps'
import { runImportListSyncJob } from './usecases/import-lists'
import { runStorageScanJob } from './usecases/storage-scans'

/**
 * What runs a job of each kind. The kinds that read AirMeta wait out its cooldown; a background
 * task skips only its steps that read it.
 */
export function jobHandlers(env: Env, deps: Deps, trace?: TraceContext): JobHandlers {
  const cooldown = metadataCooldownGate(deps)
  return {
    background_task: backgroundTaskHandler(backgroundTaskAction(env), cooldown, trace),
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
  }
}

async function rebuildCollections(deps: Deps, trace: TraceContext | undefined) {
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
