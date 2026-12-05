import { createMembersRepo } from '@server/adapters/repos/members'
import { type JellyfinDeps, MemoryCache, TmdbClient } from '@tftt/airfin-core'
import { version } from '../package.json'
import { createAirMetaArtistAlbums } from './adapters/gateways/airmeta-artist-albums'
import { createAirMetaBookIds } from './adapters/gateways/airmeta-book-ids'
import { createAirMetaMusicCharts } from './adapters/gateways/airmeta-music-charts'
import { createAirMetaMusicIds } from './adapters/gateways/airmeta-music-ids'
import { createAirMetaMusicSearch } from './adapters/gateways/airmeta-music-search'
import { CLOUD_ORIGIN, createCloud } from './adapters/gateways/cloud'
import { downloadSourceContentGateway } from './adapters/gateways/download-source-content'
import { createDownloaderHubGateway } from './adapters/gateways/downloader-hub'
import { downloaderGateways } from './adapters/gateways/downloaders'
import { indexerGateways } from './adapters/gateways/indexers'
import { createJellyfinAuth, createJellyfinStorageRegistry } from './adapters/gateways/jellyfin'
import { createLiveHubGateway } from './adapters/gateways/live-hub'
import { createCloudflareMailer } from './adapters/gateways/mailer'
import { createMetadataCloud } from './adapters/gateways/metadata-cloud'
import { createNodeProofVerifier } from './adapters/gateways/node-proof'
import { createNotifier } from './adapters/gateways/notifiers'
import { createSecretSealer } from './adapters/gateways/secret-sealer'
import { storageGateways } from './adapters/gateways/storages'
import { createStoredFileAccessCache } from './adapters/gateways/stored-file-access-cache'
import { storedFileProxy } from './adapters/gateways/stored-file-proxy'
import { createStreamBuffer } from './adapters/gateways/stream-buffer'
import { openAiCompatibleTranslator } from './adapters/gateways/subtitle-translator'
import { createZpanOAuth } from './adapters/gateways/zpan-oauth'
import { createMusicBrainzMusicProvider } from './adapters/music-catalogs/musicbrainz'
import { createMusicPlatformRegistry } from './adapters/music-platforms/registry'
import { aniZipEpisodes } from './adapters/providers/anizip'
import { artistProfileProvider } from './adapters/providers/artist-profile'
import { bookAddonsProvider } from './adapters/providers/book-addons'
import { createOpenLibraryBookProvider } from './adapters/providers/books'
import { createNovelCatalogue } from './adapters/providers/daosearch'
import { createDeezerArtwork } from './adapters/providers/deezer-artwork'
import { doubanLibraryImporter } from './adapters/providers/douban'
import { createImportListFetcher } from './adapters/providers/import-lists'
import { createMetadataAddonsProvider } from './adapters/providers/metadata-addons'
import { createAirMetaNovelChapterLists, createAirMetaNovels } from './adapters/providers/novels'
import { createSubtitleProviders } from './adapters/providers/subtitle-sources'
import { createTmdbMediaProvider } from './adapters/providers/tmdb'
import { createTraktGateway } from './adapters/providers/trakt'
import { createTvmazeAirTimes } from './adapters/providers/tvmaze'
import { createAccountPreferencesRepo } from './adapters/repos/account-preferences'
import { createAccounts } from './adapters/repos/accounts'
import { createAppPasswordsRepo } from './adapters/repos/app-passwords'
import { createBackgroundTasksRepo } from './adapters/repos/background-tasks'
import { createBookAnnotationsRepo } from './adapters/repos/book-annotations'
import { createBookIdentitiesRepo } from './adapters/repos/book-identities'
import { createBookLibraryRepo } from './adapters/repos/book-library'
import { createCalendarSchedulesRepo } from './adapters/repos/calendar-schedules'
import { createCollectionsRepo } from './adapters/repos/collections'
import { createConnectorLoginAttemptsRepo } from './adapters/repos/connector-login-attempts'
import { createConnectorSyncJobsRepo } from './adapters/repos/connector-sync-jobs'
import { createConnectorsRepo } from './adapters/repos/connectors'
import { createDispatchLanesRepo } from './adapters/repos/dispatch-lanes'
import { createDownloadUploadsRepo } from './adapters/repos/download-uploads'
import { createDownloadersRepo } from './adapters/repos/downloaders'
import { createDownloadsRepo } from './adapters/repos/downloads'
import { createFetchedSubtitlesRepo } from './adapters/repos/fetched-subtitles'
import {
  createFulfilmentRulesRepo,
  createMemberNeverGetRepo,
  createNeverGetRepo,
  createRequestPoliciesRepo,
} from './adapters/repos/fulfilment'
import { createHostedUsageRepo } from './adapters/repos/hosted-usage'
import { createImportItemsRepo, createImportListsRepo, createImportRefCache } from './adapters/repos/imports'
import { createIndexerChecksRepo } from './adapters/repos/indexer-checks'
import { createIndexersRepo } from './adapters/repos/indexers'
import { createInstanceRegistrationsRepo } from './adapters/repos/instance-registrations'
import { createInstanceSettingsRepo } from './adapters/repos/instance-settings'
import { createLibraryRepo } from './adapters/repos/library'
import { createMediaFilesRepo } from './adapters/repos/media-files'
import { createMediaSegmentsGateway } from './adapters/repos/media-segments'
import { createMediaServerCatalog } from './adapters/repos/media-server-catalog'
import { createMediaSourcesRepo } from './adapters/repos/media-sources'
import { createMediaSubscriptionsRepo } from './adapters/repos/media-subscriptions'
import { createMetadataSettingsRepo } from './adapters/repos/metadata-settings'
import { createMusicArtistProfilesRepo } from './adapters/repos/music-artist-profiles'
import { createMusicArtworkRepo } from './adapters/repos/music-artwork'
import { createMusicCollectionsRepo } from './adapters/repos/music-collections'
import { createMusicDownloadKeysRepo } from './adapters/repos/music-download-keys'
import { createMusicLibraryRepo } from './adapters/repos/music-library'
import { createMusicSourcesRepo } from './adapters/repos/music-sources'
import { createNotificationsRepo } from './adapters/repos/notifications'
import { createNovelFollowsRepo } from './adapters/repos/novel-follows'
import { createPlayStateRepo } from './adapters/repos/play-state'
import { createPlayerPreferencesRepo } from './adapters/repos/player-preferences'
import { createPlaylistsRepo } from './adapters/repos/playlists'
import { createProofReplayRepo } from './adapters/repos/proof-replays'
import { createReadingCardsRepo } from './adapters/repos/reading-cards'
import { createRequestsRepo } from './adapters/repos/requests'
import { createStorageScanFilesRepo } from './adapters/repos/storage-scan-files'
import { createStorageScansRepo } from './adapters/repos/storage-scans'
import { createStoragesRepo } from './adapters/repos/storages'
import { createStremioTokensRepo } from './adapters/repos/stremio-tokens'
import { createSubtitleSettingsRepo } from './adapters/repos/subtitle-settings'
import { createSubtitlesRepo } from './adapters/repos/subtitles'
import { createTitleSummariesRepo } from './adapters/repos/title-summaries'
import { createTorrentSnapshotsRepo } from './adapters/repos/torrents'
import { readConfig, readResourceConfig } from './config'
import { createDb } from './db/client'
import { validateConnectorCredentialsSecret } from './domain/connector-credentials'
import type { Env, RawEnv } from './env'
import { type TraceContext, traceCarrier } from './observability/trace'
import type { BackgroundTaskMessage } from './usecases/background-tasks'
import type { ConnectorSyncMessage } from './usecases/connectors'
import type { Deps } from './usecases/deps'
import type { DownloadReconciliationMessage } from './usecases/downloads'
import type { ImportListSyncMessage } from './usecases/import-lists'
import { resolveRuntime } from './usecases/instance-settings'
import { withLiveDownloaders, withLiveDownloads, withLiveRequests, withLiveStorageScans } from './usecases/live-events'
import { resolveSourceTarget } from './usecases/media-sources'
import { holdMetadataCooldown } from './usecases/metadata-cooldown'
import { withMusicArtwork } from './usecases/music-artwork'
import { withComposedMusicSearch } from './usecases/music-search'
import type { NotificationDeliveryMessage } from './usecases/notifications'
import type { RequestFulfilmentMessage } from './usecases/request-fulfilment'
import { ResourceUnavailableError } from './usecases/resource-errors'
import type { StorageScanMessage } from './usecases/storage-scans'

/**
 * The environment with the secrets, the site origin and the Admin › Instance settings filled in
 * from D1 (see usecases/instance-settings). `requestOrigin` is the origin a request came in on,
 * which names the site when nothing else does.
 */
export async function resolveRuntimeEnv(env: RawEnv, requestOrigin?: string): Promise<Env> {
  const runtime = await resolveRuntime(
    { instanceSettingsRepo: createInstanceSettingsRepo(createDb(env)) },
    {
      instanceSecret: env.AIRKINO_SECRET?.trim() || undefined,
      siteOrigin: env.PUBLIC_APP_ORIGIN?.trim() || undefined,
    },
    requestOrigin,
    Date.now(),
  )
  return {
    ...env,
    authSecret: runtime.authSecret,
    connectorCredentialsSecret: runtime.connectorCredentialsSecret,
    downloadResourceRefSecret: runtime.downloadResourceRefSecret,
    PUBLIC_APP_ORIGIN: runtime.siteOrigin,
    siteOriginSource: runtime.siteOriginSource,
    settings: runtime.settings,
  }
}

export function createDeps(env: Env, trace?: TraceContext, defer?: Deps['defer']): Deps {
  const db = createDb(env)
  const config = readConfig(env)
  const cloudOrigin = config.cloudOrigin ?? CLOUD_ORIGIN
  const instanceSettingsRepo = createInstanceSettingsRepo(db)
  const metadataCloud = createMetadataCloud(config.metadataOrigin, fetch, Date.now, {
    cacheListing: config.metadataListingCache !== false,
    onBusy: (seconds) => holdMetadataCooldown({ instanceSettingsRepo }, seconds, Date.now()),
  })
  const metadataAddons = createMetadataAddonsProvider(config.metadataOrigin)
  const charts = createAirMetaMusicCharts(config.metadataOrigin)
  const musicArtwork = createDeezerArtwork(metadataCloud)
  const musicArtworkRepo = createMusicArtworkRepo(db)
  const musicArtistProfilesRepo = createMusicArtistProfilesRepo(db)
  const metadataSettingsRepo = createMetadataSettingsRepo(db, env.connectorCredentialsSecret)
  const mailer =
    env.EMAIL && env.settings.mailFrom ? createCloudflareMailer(env.EMAIL, env.settings.mailFrom) : undefined
  const live = env.LIVE_HUB ? createLiveHubGateway(env.LIVE_HUB) : undefined
  const secretSealer = createSecretSealer(() => storageCredentialsSecret(env))
  const dispatchLanesRepo = createDispatchLanesRepo(db)
  return {
    backgroundTasksRepo: createBackgroundTasksRepo(db),
    backgroundTaskQueue: {
      async enqueue(taskId, runId) {
        const message: BackgroundTaskMessage = { type: 'background_task', taskId, runId, ...traceCarrier(trace) }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message)
      },
    },
    connectorLoginQueue: {
      async enqueue(input, delaySeconds) {
        await env.MEDIA_DOWNLOAD_DISPATCH.send(
          { type: 'connector_login_poll', ...input, ...traceCarrier(trace) },
          delaySeconds ? { delaySeconds } : undefined,
        )
      },
    },
    downloadSourceContent: downloadSourceContentGateway,
    accounts: createAccounts(db, config, mailer),
    nodeProofVerifier: createNodeProofVerifier(),
    proofReplays: createProofReplayRepo(db),
    libraryRepo: createLibraryRepo(db),
    bookIdentitiesRepo: createBookIdentitiesRepo(db),
    readingCardsRepo: createReadingCardsRepo(db),
    titleSummariesRepo: createTitleSummariesRepo(db),
    defer,
    calendarSchedulesRepo: createCalendarSchedulesRepo(db),
    connectorsRepo: createConnectorsRepo(db),
    connectorLoginAttemptsRepo: createConnectorLoginAttemptsRepo(db),
    musicSourcesRepo: createMusicSourcesRepo(db),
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
    downloadsRepo: withLiveDownloads(createDownloadsRepo(db), live),
    requestsRepo: withLiveRequests(createRequestsRepo(db), live),
    requestPoliciesRepo: createRequestPoliciesRepo(db),
    membersRepo: createMembersRepo(db),
    fulfilmentRulesRepo: createFulfilmentRulesRepo(db),
    neverGetRepo: createNeverGetRepo(db),
    memberNeverGetRepo: createMemberNeverGetRepo(db),
    indexerChecksRepo: createIndexerChecksRepo(db),
    requestFulfilmentQueue: {
      async enqueue(input, delaySeconds) {
        const message: RequestFulfilmentMessage = { type: 'request_fulfilment', ...input, ...traceCarrier(trace) }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
      },
    },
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
    dispatchLanesRepo,
    downloadersRepo: withLiveDownloaders(createDownloadersRepo(db), live),
    instanceRegistrationsRepo: createInstanceRegistrationsRepo(db),
    instanceSettingsRepo,
    hostedUsageRepo: createHostedUsageRepo(db),
    licensing: {
      cloud: createCloud(cloudOrigin),
      instanceUrl: config.appOrigin,
      version,
    },
    storagesRepo: createStoragesRepo(db),
    downloadUploadsRepo: createDownloadUploadsRepo(db),
    mediaFilesRepo: createMediaFilesRepo(db),
    musicLibraryRepo: createMusicLibraryRepo(db),
    bookLibraryRepo: createBookLibraryRepo(db),
    bookAnnotationsRepo: createBookAnnotationsRepo(db),
    mediaServerCatalog: createMediaServerCatalog(db),
    playStateRepo: createPlayStateRepo(db),
    collectionsRepo: createCollectionsRepo(db),
    playlistsRepo: createPlaylistsRepo(db),
    mediaSegments: createMediaSegmentsGateway(db),
    subtitlesRepo: createSubtitlesRepo(db),
    fetchedSubtitlesRepo: createFetchedSubtitlesRepo(db),
    subtitleSettingsRepo: createSubtitleSettingsRepo(db),
    subtitleProviders: createSubtitleProviders(),
    subtitleTranslator: openAiCompatibleTranslator,
    playerPreferencesRepo: createPlayerPreferencesRepo(db),
    accountPreferencesRepo: createAccountPreferencesRepo(db),
    appPasswordsRepo: createAppPasswordsRepo(db),
    storageScansRepo: withLiveStorageScans(createStorageScansRepo(db), live),
    storageScanFilesRepo: createStorageScanFilesRepo(db),
    storageScanQueue: {
      async enqueue(input) {
        const message: StorageScanMessage = { type: 'storage_scan', ...input, ...traceCarrier(trace) }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message)
      },
    },
    stremioTokensRepo: createStremioTokensRepo(db),
    storageGateways,
    zpanOAuth: createZpanOAuth(),
    storedFileProxy,
    storedFileAccessCache: createStoredFileAccessCache({
      // The DOM lib's CacheStorage hides the Workers one's `default` cache.
      cache: typeof caches === 'undefined' ? undefined : (caches as unknown as { default: Cache }).default,
      sealer: secretSealer,
    }),
    downloaderHub: env.DOWNLOADER_HUB ? createDownloaderHubGateway(env.DOWNLOADER_HUB) : undefined,
    streamBuffer: createStreamBuffer(env.STREAM_BUFFER),
    indexersRepo: createIndexersRepo(db),
    torrentSnapshotsRepo: createTorrentSnapshotsRepo(db),
    mediaSourcesRepo: createMediaSourcesRepo(db),
    metadataSettingsRepo,
    metadataAddons,
    metadataCloud,
    downloaderGateways,
    indexerGateways,
    mediaProvider: createTmdbMediaProvider(metadataCloud, config.metadataOrigin),
    bookProvider: createOpenLibraryBookProvider(config.metadataOrigin),
    bookAddons: bookAddonsProvider,
    musicProvider: withMusicArtwork(
      withComposedMusicSearch(
        createMusicBrainzMusicProvider(config.metadataOrigin),
        createAirMetaMusicSearch(config.metadataOrigin),
        { metadataCloud, metadataSettingsRepo },
        metadataCloud.baseUrl('musicbrainz'),
      ),
      {
        metadataCloud,
        musicArtwork,
        musicArtworkRepo,
        dispatchLanesRepo,
        metadataSettingsRepo,
        metadataAddons,
        instanceSettingsRepo,
      },
    ),
    artistProfile: artistProfileProvider,
    musicArtistProfilesRepo,
    musicArtwork,
    musicArtworkRepo,
    artistAlbums: createAirMetaArtistAlbums(config.metadataOrigin),
    musicCharts: charts.deezer,
    musicCountryCharts: charts.appleMusic,
    spotifyCharts: charts.spotify,
    listenBrainzCharts: charts.listenBrainz,
    musicIds: createAirMetaMusicIds(metadataCloud),
    bookIds: createAirMetaBookIds(metadataCloud),
    airTimes: createTvmazeAirTimes(config.metadataOrigin),
    novelProvider: createAirMetaNovels(config.metadataOrigin),
    novelCatalogue: createNovelCatalogue(env.AIRMETA_NOVELS),
    novelChapterLists: createAirMetaNovelChapterLists(metadataCloud),
    novelFollowsRepo: createNovelFollowsRepo(db),
    animeEpisodes: aniZipEpisodes,
    libraryImporters: { douban: doubanLibraryImporter },
    importItemsRepo: createImportItemsRepo(db),
    importListsRepo: createImportListsRepo(db),
    importRefCache: createImportRefCache(db),
    importListFetcher: createImportListFetcher(),
    importListSyncQueue: {
      async enqueue(input, delaySeconds) {
        const message: ImportListSyncMessage = { type: 'import_list_sync', ...input, ...traceCarrier(trace) }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
      },
    },
    trakt: env.settings.trakt ? createTraktGateway(env.settings.trakt) : undefined,
    musicPlatforms: createMusicPlatformRegistry(),
    notificationsRepo: createNotificationsRepo(db),
    notifier: createNotifier(mailer),
    secretSealer,
    notificationQueue: {
      async enqueue(deliveryId, delaySeconds) {
        const message: NotificationDeliveryMessage = {
          type: 'notification_delivery',
          deliveryId,
          ...traceCarrier(trace),
        }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
      },
    },
  }
}

/** The secret storage credentials are encrypted with. */
export function storageCredentialsSecret(env: Env): string {
  const secret = env.connectorCredentialsSecret?.trim() ?? ''
  validateConnectorCredentialsSecret(secret)
  return secret
}

/** What the built-in Jellyfin server needs for one request. */
export async function createJellyfinDeps(env: Env): Promise<JellyfinDeps> {
  const deps = createDeps(env)
  const cache = new MemoryCache()
  return {
    db: createDb(env),
    auth: createJellyfinAuth(deps),
    storage: createJellyfinStorageRegistry(deps, storageCredentialsSecret(env)),
    cache,
    tmdb: await jellyfinTmdbClient(deps, cache),
    server: { id: await jellyfinServerId(env), name: 'Airkino', language: 'zh-CN' },
  }
}

// TMDB is optional to the Jellyfin server: without a source it serves the libraries and only
// skips person details and TMDB-based plugins.
async function jellyfinTmdbClient(deps: ReturnType<typeof createDeps>, cache: MemoryCache): Promise<TmdbClient> {
  try {
    const source = await resolveSourceTarget(deps, 'tmdb')
    return new TmdbClient({ apiKey: source.auth?.apiKey, baseUrl: source.baseUrl, language: source.language, cache })
  } catch (error) {
    if (error instanceof ResourceUnavailableError) return new TmdbClient({ cache })
    throw error
  }
}

/** A stable Jellyfin server id for this instance, derived from its origin. */
async function jellyfinServerId(env: Env): Promise<string> {
  const { appOrigin } = readResourceConfig(env)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(appOrigin)))
  return [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
