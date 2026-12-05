import { createDeps, storageCredentialsSecret } from './composition'
import type { Env } from './env'
import type { TraceContext } from './observability/trace'
import type { BackgroundTaskMode, BackgroundTaskStep } from './usecases/background-tasks'
import { backfillBookFiles } from './usecases/book-files'
import { reconcileCollections } from './usecases/collections'
import { recoverQueuedConnectorSyncJobs, syncEnabledConnectors } from './usecases/connectors'
import type { Deps } from './usecases/deps'
import { rerouteQueuedDownloads } from './usecases/download-routing'
import { cancelLongPausedDownloads, recoverDownloadReconciliations } from './usecases/downloads'
import { syncDueImportLists } from './usecases/import-lists'
import { probeEnabledIndexers } from './usecases/indexers'
import { syncLicense } from './usecases/license'
import { backfillMediaFiles } from './usecases/media-files'
import { backfillMediaServerCatalog } from './usecases/media-server'
import { purgeRemovedMembers } from './usecases/members'
import { refreshLibraryMetadata } from './usecases/metadata'
import { refreshMusicChartSnapshots } from './usecases/music-charts'
import { backfillMusicFiles } from './usecases/music-files'
import { matchMusicTracks } from './usecases/music-matching'
import { checkInstanceHealth, deliverDueNotifications } from './usecases/notifications'
import { checkFollowedNovels } from './usecases/novel-follows'
import { fulfilDueRequests } from './usecases/request-fulfilment'
import { recoverStorageScans } from './usecases/storage-scans'
import { searchSubtitles } from './usecases/subtitles'
import { refreshZpanSessions } from './usecases/zpan-authorization'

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
  'check-followed-novels': ({ deps, env }) => checkFollowedNovels(deps, env.PUBLIC_APP_ORIGIN),
  'refresh-music-charts': ({ deps }) => refreshMusicChartSnapshots(deps),
  'purge-removed-members': ({ deps }) => purgeRemovedMembers(deps, Date.now()),
  'recover-connector-syncs': ({ deps }) => recoverQueuedConnectorSyncJobs(deps),
  'sync-connectors': ({ deps, env }) => syncEnabledConnectors(deps, env),
  'sync-import-lists': ({ deps }) => syncDueImportLists(deps),
  'recover-download-reconciliations': ({ deps }) => recoverDownloadReconciliations(deps),
  'expire-torrent-snapshots': ({ deps }) => deps.torrentSnapshotsRepo.deleteExpired(new Date().toISOString(), 1_000),
  'backfill-media-files': ({ deps }) => backfillMediaFiles(deps),
  'backfill-music-files': ({ deps }) => backfillMusicFiles(deps),
  'backfill-book-files': ({ deps }) => backfillBookFiles(deps),
  'backfill-media-server-catalog': ({ deps, storageSecret }) => backfillMediaServerCatalog(deps, storageSecret()),
  'recover-storage-scans': ({ deps }) => recoverStorageScans(deps),
  'refresh-zpan-sessions': ({ deps, storageSecret }) => refreshZpanSessions(deps, storageSecret()),
  'refresh-library-metadata': ({ deps, storageSecret }) => refreshLibraryMetadata(deps, storageSecret()),
  'sync-license': ({ deps, storageSecret }) => syncLicense(deps, storageSecret()),
}

export function backgroundTaskAction(env: Env) {
  return (step: BackgroundTaskStep, mode: BackgroundTaskMode, trace: TraceContext) =>
    actions[step]({ deps: createDeps(env, trace), env, storageSecret: () => storageCredentialsSecret(env), mode })
}
