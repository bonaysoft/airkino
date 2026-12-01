import { downloadSourceContentGateway } from './adapters/gateways/download-source-content'
import { createDownloaderHubGateway } from './adapters/gateways/downloader-hub'
import { downloaderGateways } from './adapters/gateways/downloaders'
import { indexerGateways } from './adapters/gateways/indexers'
import { createDpopTokenValidator, createOidcClient } from './adapters/gateways/oidc'
import { storageGateways } from './adapters/gateways/storages'
import { createStreamBuffer } from './adapters/gateways/stream-buffer'
import { musicBrainzMusicProvider } from './adapters/music-catalogs/musicbrainz'
import { createMusicConnectorRegistry } from './adapters/music-connectors/registry'
import { openLibraryBookProvider } from './adapters/providers/books'
import { doubanLibraryImporter } from './adapters/providers/douban'
import { tmdbMediaProvider } from './adapters/providers/tmdb'
import { createConnectorLoginAttemptsRepo } from './adapters/repos/connector-login-attempts'
import { createConnectorSyncJobsRepo } from './adapters/repos/connector-sync-jobs'
import { createConnectorsRepo } from './adapters/repos/connectors'
import { createDownloadUploadsRepo } from './adapters/repos/download-uploads'
import { createDownloadersRepo } from './adapters/repos/downloaders'
import { createDownloadsRepo } from './adapters/repos/downloads'
import { createIdentityRepo } from './adapters/repos/identity'
import { createIndexersRepo } from './adapters/repos/indexers'
import { createLibraryRepo } from './adapters/repos/library'
import {
  createDispatchLanesRepo,
  createDownloadRecordsRepo,
  createMediaSubscriptionsRepo,
} from './adapters/repos/media-downloads'
import { createMediaFilesRepo } from './adapters/repos/media-files'
import { createMediaSourcesRepo } from './adapters/repos/media-sources'
import { createMusicCollectionsRepo } from './adapters/repos/music-collections'
import { createMusicDownloadKeysRepo } from './adapters/repos/music-download-keys'
import { createRequestsRepo } from './adapters/repos/requests'
import { createStoragesRepo } from './adapters/repos/storages'
import { createTorrentSnapshotsRepo } from './adapters/repos/torrents'
import { readConfig } from './config'
import { createDb } from './db/client'
import type { Env } from './env'
import { type TraceContext, traceCarrier } from './observability/trace'
import type { ConnectorSyncMessage } from './usecases/connectors'
import type { Deps } from './usecases/deps'
import type { DownloadReconciliationMessage } from './usecases/downloads'

export function createDeps(env: Env, trace?: TraceContext): Deps {
  const db = createDb(env)
  const config = readConfig(env)
  return {
    connectorLoginQueue: {
      async enqueue(input, delaySeconds) {
        await env.MEDIA_DOWNLOAD_DISPATCH.send(
          { type: 'connector_login_poll', ...input, ...traceCarrier(trace) },
          delaySeconds ? { delaySeconds } : undefined,
        )
      },
    },
    downloadSourceContent: downloadSourceContentGateway,
    identityRepo: createIdentityRepo(db),
    oidcClient: createOidcClient(config.oidc),
    dpopTokenValidator: createDpopTokenValidator(config),
    libraryRepo: createLibraryRepo(db),
    connectorsRepo: createConnectorsRepo(db),
    connectorLoginAttemptsRepo: createConnectorLoginAttemptsRepo(db),
    connectorSyncJobsRepo: createConnectorSyncJobsRepo(db),
    connectorSyncQueue: {
      async enqueue(input) {
        const message: ConnectorSyncMessage = { type: 'connector_sync', ...input, ...traceCarrier(trace) }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message)
      },
    },
    musicCollectionsRepo: createMusicCollectionsRepo(db),
    musicDownloadKeysRepo: createMusicDownloadKeysRepo(db),
    mediaSubscriptionsRepo: createMediaSubscriptionsRepo(db),
    downloadRecordsRepo: createDownloadRecordsRepo(db),
    downloadsRepo: createDownloadsRepo(db),
    requestsRepo: createRequestsRepo(db),
    downloadReconciliationQueue: {
      async enqueue(input, delaySeconds) {
        const message: DownloadReconciliationMessage = {
          type: 'download_reconciliation',
          ...input,
          ...traceCarrier(trace),
        }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
      },
    },
    dispatchLanesRepo: createDispatchLanesRepo(db),
    downloadDispatchQueue: {
      async wake(laneKey, delaySeconds) {
        await env.MEDIA_DOWNLOAD_DISPATCH.send(
          { laneKey, ...traceCarrier(trace) },
          delaySeconds ? { delaySeconds } : undefined,
        )
      },
    },
    downloadersRepo: createDownloadersRepo(db),
    storagesRepo: createStoragesRepo(db),
    downloadUploadsRepo: createDownloadUploadsRepo(db),
    mediaFilesRepo: createMediaFilesRepo(db),
    storageGateways,
    downloaderHub: env.DOWNLOADER_HUB ? createDownloaderHubGateway(env.DOWNLOADER_HUB) : undefined,
    streamBuffer: createStreamBuffer(env.STREAM_BUFFER),
    indexersRepo: createIndexersRepo(db),
    torrentSnapshotsRepo: createTorrentSnapshotsRepo(db),
    mediaSourcesRepo: createMediaSourcesRepo(db),
    tmdbManagedBaseUrl: config.tmdbManagedBaseUrl,
    downloaderGateways,
    indexerGateways,
    mediaProvider: tmdbMediaProvider,
    bookProvider: openLibraryBookProvider,
    musicProvider: musicBrainzMusicProvider,
    libraryImporters: { douban: doubanLibraryImporter },
    musicConnectors: createMusicConnectorRegistry(),
  }
}
