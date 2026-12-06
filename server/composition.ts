import { ResourceUnavailableError } from '@server/kernel/errors'
import { type JellyfinDeps, MemoryCache, TmdbClient } from '@tftt/airfin-core'
import { version } from '../package.json'
import { CLOUD_ORIGIN, createCloud, signInstanceProof } from './adapters/gateways/cloud'
import { downloadSourceContentGateway } from './adapters/gateways/download-source-content'
import { createJellyfinAuth, createJellyfinStorageRegistry } from './adapters/gateways/jellyfin'
import { createLiveHubGateway } from './adapters/gateways/live-hub'
import { createCloudflareMailer } from './adapters/gateways/mailer'
import { createStreamBuffer } from './adapters/gateways/stream-buffer'
import { openAiCompatibleTranslator } from './adapters/gateways/subtitle-translator'
import { createZpanOAuth } from './adapters/gateways/zpan-oauth'
import { createMusicPlatformRegistry } from './adapters/music-platforms/registry'
import { doubanLibraryImporter } from './adapters/providers/douban'
import { createImportListFetcher } from './adapters/providers/import-lists'
import { createSubtitleProviders } from './adapters/providers/subtitle-sources'
import { createTraktGateway } from './adapters/providers/trakt'
import { createBookProgressRepo } from './adapters/repos/book-progress'
import { createCalendarSchedulesRepo } from './adapters/repos/calendar-schedules'
import { createConnectorLoginAttemptsRepo } from './adapters/repos/connector-login-attempts'
import { createConnectorsRepo } from './adapters/repos/connectors'
import { createImportItemsRepo, createImportListsRepo, createImportRefCache } from './adapters/repos/imports'
import { createLibraryRepo } from './adapters/repos/library'
import { createMusicCollectionsRepo } from './adapters/repos/music-collections'
import { createReadingCardsRepo } from './adapters/repos/reading-cards'
import { createRequestsRepo } from './adapters/repos/requests'
import { createSubscriptionsRepo } from './adapters/repos/subscriptions'
import { createTitleSummariesRepo } from './adapters/repos/title-summaries'
import { readConfig, readResourceConfig } from './config'
import { createDb } from './db/client'
import { validateConnectorCredentialsSecret } from './domain/connector-credentials'
import type { Env, RawEnv } from './env'
import { createAcquisition } from './modules/acquisition/wiring'
import { createIdentity } from './modules/identity/wiring'
import { createLibrary } from './modules/library/wiring'
import { resolveSourceTarget } from './modules/metadata'
import { createMetadata, createMetadataTransport } from './modules/metadata/wiring'
import type { NotificationDeliveryMessage } from './modules/notifications'
import { createNotifications } from './modules/notifications/wiring'
import { type JobMessage, resolveRuntime } from './modules/platform'
import { createPlatform, createSiteSettingsRepo } from './modules/platform/wiring'
import { createStorage } from './modules/storage/wiring'
import { type TraceContext, traceCarrier } from './observability/trace'
import type { Deps } from './usecases/deps'
import type { DownloadReconciliationMessage } from './usecases/downloads'
import { readInstanceIdentity } from './usecases/license'
import { withLiveDownloaders, withLiveDownloads, withLiveJobs, withLiveRequests } from './usecases/live-events'
import type { RequestFulfilmentMessage } from './usecases/request-fulfilment'

/**
 * The environment with the secrets, the site origin and the Admin › Instance settings filled in
 * from D1 (see the platform module's runtime). `requestOrigin` is the origin a request came in on,
 * which names the site when nothing else does.
 */
export async function resolveRuntimeEnv(env: RawEnv, requestOrigin?: string): Promise<Env> {
  const runtime = await resolveRuntime(
    { siteSettingsRepo: createSiteSettingsRepo(createDb(env)) },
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
  const platform = createPlatform(db, () => storageCredentialsSecret(env), {
    async send(jobId, delaySeconds) {
      const message: JobMessage = { type: 'job', jobId, ...traceCarrier(trace) }
      await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
    },
  })
  const { siteSettings, secretSealer } = platform
  const metadataTransport = createMetadataTransport(
    metadataWiring(config, () => readInstanceIdentity({ siteSettings })),
  )
  const mailer =
    env.EMAIL && env.settings.mailFrom ? createCloudflareMailer(env.EMAIL, env.settings.mailFrom) : undefined
  const live = env.LIVE_HUB ? createLiveHubGateway(env.LIVE_HUB) : undefined
  const acquisition = createAcquisition(db, env.DOWNLOADER_HUB)
  return {
    ...platform,
    jobsRepo: withLiveJobs(platform.jobsRepo, live),
    ...createIdentity(db, config, mailer),
    ...createMetadata(db, platform, metadataTransport, { cacheListing: config.metadataListingCache !== false }),
    ...acquisition,
    connectorLoginQueue: {
      async enqueue(input, delaySeconds) {
        await env.MEDIA_DOWNLOAD_DISPATCH.send(
          { type: 'connector_login_poll', ...input, ...traceCarrier(trace) },
          delaySeconds ? { delaySeconds } : undefined,
        )
      },
    },
    downloadSourceContent: downloadSourceContentGateway,
    libraryRepo: createLibraryRepo(db),
    readingCardsRepo: createReadingCardsRepo(db),
    titleSummariesRepo: createTitleSummariesRepo(db),
    defer,
    calendarSchedulesRepo: createCalendarSchedulesRepo(db),
    connectorsRepo: createConnectorsRepo(db),
    connectorLoginAttemptsRepo: createConnectorLoginAttemptsRepo(db),
    musicCollectionsRepo: createMusicCollectionsRepo(db),
    downloadsRepo: withLiveDownloads(acquisition.downloadsRepo, live),
    requestsRepo: withLiveRequests(createRequestsRepo(db), live),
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
    downloadersRepo: withLiveDownloaders(acquisition.downloadersRepo, live),
    licensing: {
      cloud: createCloud(cloudOrigin),
      instanceUrl: config.appOrigin,
      version,
    },
    ...createLibrary(db, metadataTransport.fetch),
    bookProgressRepo: createBookProgressRepo(db),
    subtitleProviders: createSubtitleProviders(),
    subtitleTranslator: openAiCompatibleTranslator,
    ...createStorage(db, secretSealer),
    zpanOAuth: createZpanOAuth(),
    streamBuffer: createStreamBuffer(env.STREAM_BUFFER),
    subscriptionsRepo: createSubscriptionsRepo(db),
    libraryImporters: { douban: doubanLibraryImporter },
    importItemsRepo: createImportItemsRepo(db),
    importListsRepo: createImportListsRepo(db),
    importRefCache: createImportRefCache(db),
    importListFetcher: createImportListFetcher(),
    trakt: env.settings.trakt ? createTraktGateway(env.settings.trakt) : undefined,
    musicPlatforms: createMusicPlatformRegistry(),
    ...createNotifications(db, mailer, {
      async enqueue(deliveryId, delaySeconds) {
        const message: NotificationDeliveryMessage = {
          type: 'notification_delivery',
          deliveryId,
          ...traceCarrier(trace),
        }
        await env.MEDIA_DOWNLOAD_DISPATCH.send(message, delaySeconds ? { delaySeconds } : undefined)
      },
    }),
  }
}

/** How this instance reaches AirMeta: at the configured origin, as the registered instance. */
function metadataWiring(
  config: ReturnType<typeof readConfig>,
  registration: Parameters<typeof createMetadataTransport>[0]['registration'],
) {
  return {
    origin: config.metadataOrigin,
    registration,
    signProof: signInstanceProof,
    cacheListing: config.metadataListingCache !== false,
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
  const metadata = createMetadataTransport(metadataWiring(readConfig(env), () => readInstanceIdentity(deps)))
  return {
    db: createDb(env),
    auth: createJellyfinAuth(deps),
    storage: createJellyfinStorageRegistry(deps, storageCredentialsSecret(env)),
    cache,
    tmdb: await jellyfinTmdbClient(deps, cache, metadata.fetch),
    server: { id: await jellyfinServerId(env), name: 'Airkino', language: 'zh-CN' },
  }
}

// TMDB is optional to the Jellyfin server: without a source it serves the libraries and only
// skips person details and TMDB-based plugins.
async function jellyfinTmdbClient(
  deps: ReturnType<typeof createDeps>,
  cache: MemoryCache,
  fetchFn: typeof fetch,
): Promise<TmdbClient> {
  try {
    const source = await resolveSourceTarget(deps, 'tmdb')
    return new TmdbClient({
      apiKey: source.auth?.apiKey,
      baseUrl: source.baseUrl,
      language: source.language,
      cache,
      fetchFn,
    })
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
