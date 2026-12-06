import { deliverDueNotifications } from '@server/modules/notifications'
import { createDeps, storageCredentialsSecret } from './composition'
import type { Env } from './env'
import { purgeRemovedMembers } from './modules/identity'
import { recoverJobs, syncLicense } from './modules/platform'
import type { TraceContext } from './observability/trace'
import type { BackgroundTaskMode, BackgroundTaskStep } from './usecases/background-tasks'
import { reconcileCollections } from './usecases/collections'
import { syncEnabledConnectors } from './usecases/connectors'
import type { Deps } from './usecases/deps'
import { rerouteQueuedDownloads } from './usecases/download-routing'
import { hostedDownloads } from './usecases/downloaders'
import { cancelLongPausedDownloads, recoverDownloadReconciliations } from './usecases/downloads'
import { syncDueImportLists } from './usecases/import-lists'
import { probeEnabledIndexers } from './usecases/indexers'
import { backfillLibraryFiles } from './usecases/library-files'
import { refreshLibraryMetadata } from './usecases/metadata'
import { backfillMusicArtwork } from './usecases/music-files'
import { matchMusicTracks } from './usecases/music-matching'
import { checkInstanceHealth } from './usecases/notifications'
import { fulfilDueRequests } from './usecases/request-fulfilment'
import { checkSubscriptions } from './usecases/subscription-check'
import { searchSubtitles } from './usecases/subtitles'
import { refreshZpanSessions } from './usecases/zpan-authorization'

/** How long a finished run stays in Admin › Background tasks and can be read back by its id. */
const JOB_HISTORY_MS = 14 * 24 * 60 * 60 * 1000

type ActionContext = { deps: Deps; env: Env; storageSecret: () => string; mode: BackgroundTaskMode }

const actions: Record<BackgroundTaskStep, (context: ActionContext) => Promise<unknown>> = {
  'probe-indexers': ({ deps }) => probeEnabledIndexers(deps),
  'fulfil-requests': ({ deps, env }) => fulfilDueRequests(deps, env),
  'rebuild-collections': ({ deps, mode }) => reconcileCollections(deps, { onlyWhenChanged: mode === 'frequent' }),
  'search-subtitles': ({ deps, storageSecret }) => searchSubtitles(deps, storageSecret()),
  'check-instance-health': ({ deps, storageSecret }) => checkInstanceHealth(deps, storageSecret()),
  'deliver-notifications': ({ deps }) => deliverDueNotifications(deps),
  'cancel-paused-downloads': ({ deps, env }) => cancelLongPausedDownloads(deps, env),
  'reroute-downloads': ({ deps, env }) => rerouteQueuedDownloads(deps, env),
  'match-music': ({ deps }) => matchMusicTracks(deps),
  'check-subscriptions': async ({ deps, env }) => {
    await checkSubscriptions(deps, env)
    await syncDueImportLists(deps)
  },
  'purge-removed-members': ({ deps }) => purgeRemovedMembers(deps, Date.now()),
  'recover-subscription-checks': ({ deps }) => recoverJobs(deps, 'subscription_check'),
  'sync-connectors': ({ deps, env }) => syncEnabledConnectors(deps, env),
  'recover-download-reconciliations': ({ deps }) => recoverDownloadReconciliations(deps),
  'purge-expired-release-searches': ({ deps }) => deps.releaseSearchesRepo.purgeExpired(Date.now(), 1_000),
  // A storage scan is kept: Admin › Storages lists them, and unidentified files point at theirs.
  'purge-finished-jobs': ({ deps }) =>
    deps.jobsRepo.purgeFinished(['background_task', 'subscription_check'], Date.now() - JOB_HISTORY_MS),
  'purge-expired-leases': ({ deps }) => deps.leases.purgeExpired(Date.now()),
  'backfill-library-files': ({ deps, storageSecret }) => backfillLibraryFiles(deps, storageSecret()),
  'backfill-music-artwork': ({ deps }) => backfillMusicArtwork(deps),
  'recover-storage-scans': ({ deps }) => recoverJobs(deps, 'storage_scan'),
  'refresh-zpan-sessions': ({ deps, storageSecret }) => refreshZpanSessions(deps, storageSecret()),
  'refresh-library-metadata': ({ deps, storageSecret }) => refreshLibraryMetadata(deps, storageSecret()),
  'sync-license': ({ deps }) => syncLicense(deps, hostedDownloads(deps)),
}

export function backgroundTaskAction(env: Env) {
  return (step: BackgroundTaskStep, mode: BackgroundTaskMode, trace: TraceContext) =>
    actions[step]({ deps: createDeps(env, trace), env, storageSecret: () => storageCredentialsSecret(env), mode })
}
