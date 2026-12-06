import { ResourceUnavailableError } from '@server/kernel/errors'
import { type JellyfinDeps, MemoryCache, TmdbClient } from '@tftt/airfin-core'
import { version } from '../package.json'
import { readConfig, readResourceConfig } from './config'
import { createDb } from './db/client'
import type { Env, RawEnv } from './env'
import {
  createBookAcquisitionKind,
  createMusicAcquisitionKind,
  createVideoAcquisitionKind,
  type DownloadReconciliationMessage,
  downloadArchived,
  downloadCompleted,
  downloadFailed,
  followLicense,
  forgetMember as forgetDownloadsMember,
  forgetRequester,
  type TitleCardRead,
} from './modules/acquisition'
import {
  createAcquisition,
  createMusicPlatformRegistry,
  createStreamBuffer,
  downloadSourceContentGateway,
} from './modules/acquisition/wiring'
import { type DiscoveryDeps, editionUsage } from './modules/discovery'
import { memberRemoved } from './modules/identity'
import { createCloudflareMailer, createIdentity } from './modules/identity/wiring'
import {
  createBookLibraryKind,
  createMusicLibraryKind,
  fileDownloadedFile,
  fileFiled,
  type ItemKeepers,
  type LibraryKindReads,
  titleCard,
  videoLibraryKind,
} from './modules/library'
import {
  createJellyfinAuth,
  createJellyfinStorageRegistry,
  createLibrary,
  createSubtitleProviders,
  openAiCompatibleTranslator,
} from './modules/library/wiring'
import {
  getBook,
  metadataCooldownGate,
  readMusicAlbum,
  readMusicRecording,
  resolveSourceTarget,
} from './modules/metadata'
import { createMetadata, createMetadataTransport } from './modules/metadata/wiring'
import type { NotificationDeliveryMessage } from './modules/notifications'
import { createNotifications } from './modules/notifications/wiring'
import {
  createEvents,
  type EventSubscribers,
  type Events,
  type JobMessage,
  licenseSynced,
  on,
  type PlatformRouteDeps,
  readInstanceIdentity,
  resolveRuntime,
  validateConnectorCredentialsSecret,
} from './modules/platform'
import {
  CLOUD_ORIGIN,
  createCloud,
  createLiveHubGateway,
  createPlatform,
  createSiteSettingsRepo,
  signInstanceProof,
} from './modules/platform/wiring'
import {
  completeRequestOfFiledFile,
  createBookRequestKind,
  createMusicRequestKind,
  createVideoRequestKind,
  type MediaKinds,
  notifyDownloadFailed,
  type RequestFulfilmentMessage,
  requestWithdrawn,
  settleRequestForDownload,
  withLiveDownloaders,
  withLiveDownloads,
  withLiveJobs,
  withLiveRequests,
} from './modules/requests'
import { createRequests } from './modules/requests/wiring'
import { forgetMember } from './modules/shelf'
import { createShelf } from './modules/shelf/wiring'
import { createStorage, createZpanOAuth } from './modules/storage/wiring'
import {
  createImportListFetcher,
  createSubscriptions,
  createTraktGateway,
  doubanLibraryImporter,
} from './modules/subscriptions/wiring'
import { type TraceContext, traceCarrier } from './observability/trace'

/**
 * What every route and job is given: the deps of the module that uses every other, what the
 * platform routes are passed of the modules after the platform, and the events.
 */
export type AppDeps = DiscoveryDeps & PlatformRouteDeps & { events: Events }

/**
 * Who reacts to each event, in the order they run (ADR 0025, decision 5): the only place a
 * publisher and its subscribers meet. A subscriber is listed with `on(event, name, handle)`.
 * `credentialsSecret` opens the storages a filed file is in.
 *
 * Acquisition publishes `download.archived` for each file before `download.completed`, so the
 * library has filed what a download brought before the requests settle its request; a filing that
 * fails is retried from `jobs`, and its `file.filed` completes the request then.
 */
export function eventSubscribers(deps: AppDeps, credentialsSecret: () => string): EventSubscribers {
  return [
    on(licenseSynced, 'acquisition.follow-license', (synced) => followLicense(deps, synced)),
    on(
      downloadArchived,
      'library.file-downloaded-file',
      (file) => fileDownloadedFile(deps, credentialsSecret(), file),
      {
        readsMetadata: true,
      },
    ),
    on(fileFiled, 'requests.complete-request-of-filed-file', (filed) => completeRequestOfFiledFile(deps, filed)),
    on(downloadCompleted, 'requests.settle-request', (download) => settleRequestForDownload(deps, download)),
    on(downloadFailed, 'requests.notify-download-failed', (download) => notifyDownloadFailed(deps, download)),
    on(requestWithdrawn, 'acquisition.forget-requester', (withdrawn) => forgetRequester(deps, withdrawn)),
    on(memberRemoved, 'shelf.forget-member', (removed) => forgetMember(deps, removed)),
    on(memberRemoved, 'acquisition.forget-member', (removed) => forgetDownloadsMember(deps, removed)),
  ]
}

/**
 * What keeps a work the library's sweep would remove: a member's rows on the shelf, then the
 * subscriptions, each asked only of what the one before did not keep. The sweep moves to views
 * with RF21, which removes this.
 */
function keepers(...modules: ItemKeepers[]): ItemKeepers {
  return {
    async keptItems(itemIds) {
      const kept = new Set<string>()
      for (const keeper of modules) {
        const rest = itemIds.filter((itemId) => !kept.has(itemId))
        if (rest.length === 0) break
        for (const itemId of await keeper.keptItems(rest)) kept.add(itemId)
      }
      return kept
    },
  }
}

/** The reads the library and acquisition faces are given: a book's, an album's and a song's details, and a title's card. */
const mediaKindReads: LibraryKindReads & { titleCard: TitleCardRead } = {
  book: (deps, mediaKey) => getBook(deps, mediaKey),
  musicAlbum: readMusicAlbum,
  musicRecording: readMusicRecording,
  titleCard,
}

/**
 * The media kinds (ADR 0025, decision 10): each kind's library face, then its acquisition face
 * over it, then its requests face over both.
 */
export function assembleMediaKinds(): MediaKinds {
  const videoAcquisition = createVideoAcquisitionKind(videoLibraryKind, mediaKindReads.titleCard)
  const video = {
    library: videoLibraryKind,
    acquisition: videoAcquisition,
    request: createVideoRequestKind(videoLibraryKind, videoAcquisition),
  }
  const musicLibrary = createMusicLibraryKind(mediaKindReads)
  const musicAcquisition = createMusicAcquisitionKind(musicLibrary)
  const music = {
    library: musicLibrary,
    acquisition: musicAcquisition,
    request: createMusicRequestKind(musicLibrary, musicAcquisition),
  }
  const bookLibrary = createBookLibraryKind(mediaKindReads)
  const bookAcquisition = createBookAcquisitionKind(bookLibrary)
  const book = {
    library: bookLibrary,
    acquisition: bookAcquisition,
    request: createBookRequestKind(bookLibrary, bookAcquisition),
  }
  const all = [video, music, book]
  return {
    video,
    music,
    book,
    library: all.map((kind) => kind.library),
    acquisition: all.map((kind) => kind.acquisition),
    request: all.map((kind) => kind.request),
  }
}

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

export function createDeps(env: Env, trace?: TraceContext, defer?: AppDeps['defer']): AppDeps {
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
  const library = createLibrary(db)
  const shelf = createShelf(db, library, metadataTransport.fetch)
  const { requestsRepo } = createRequests(db, library.libraryCatalog)
  const subscriptions = createSubscriptions(db)
  const deps: AppDeps = {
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
    defer,
    downloadsRepo: withLiveDownloads(acquisition.downloadsRepo, live),
    requestsRepo: withLiveRequests(requestsRepo, live),
    mediaKinds: assembleMediaKinds(),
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
    ...library,
    ...shelf,
    subtitleProviders: createSubtitleProviders(),
    subtitleTranslator: openAiCompatibleTranslator,
    ...createStorage(db, secretSealer),
    zpanOAuth: createZpanOAuth(),
    streamBuffer: createStreamBuffer(env.STREAM_BUFFER),
    ...subscriptions,
    itemKeepers: keepers(shelf.memberRowsRepo, subscriptions.subscriptionsRepo),
    libraryImporters: { douban: doubanLibraryImporter },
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
    // What a limit counts belongs to the modules after platform; it reads these deps when used.
    editionUsage: { counted: (limit) => editionUsage(deps).counted(limit) },
    events: createEvents(
      platform,
      () => eventSubscribers(deps, () => storageCredentialsSecret(env)),
      Date.now,
      metadataCooldownGate(platform),
    ),
  }
  return deps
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
