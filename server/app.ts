import { COMMUNITY_LIMITS, PRO_REQUIRED_PROBLEM } from '@shared/editions'
import { Hono, type MiddlewareHandler } from 'hono'
import { createDeps } from './composition'
import { registerAccountRoutes } from './http/account'
import { registerAppPasswordRoutes } from './http/app-passwords'
import { registerAvailabilityRoutes } from './http/availability'
import { registerBackgroundTaskRoutes } from './http/background-tasks'
import { registerBookLibraryRoutes } from './http/book-library'
import { registerBookCoverRoutes, registerBookRoutes } from './http/books'
import { registerChartRoutes } from './http/charts'
import { registerCollectionRoutes } from './http/collections'
import { registerConnectorRoutes } from './http/connectors'
import type { AppEnv } from './http/context'
import { registerDownloadStreamRoutes, registerStreamPieceRoutes } from './http/download-streams'
import { registerDownloadUploadRoutes } from './http/download-uploads'
import { registerDownloaderRoutes, registerPublicDownloaderSessionRoutes } from './http/downloaders'
import { registerDownloadRoutes } from './http/downloads'
import { registerFulfilmentRoutes } from './http/fulfilment-rules'
import { registerIdentityRoutes } from './http/identity'
import { registerImportListRoutes } from './http/import-lists'
import { registerIndexerRoutes } from './http/indexers'
import { registerInstanceSettingsRoutes } from './http/instance-settings'
import { registerLibraryRoutes } from './http/library'
import { registerLicenseRoutes } from './http/license'
import { registerLiveRoutes } from './http/live'
import { registerPublicLocalDownloadRoutes } from './http/local-downloads'
import { registerMediaRoutes } from './http/media'
import { registerMediaFileRoutes, registerPublicPlayRoutes } from './http/media-files'
import { registerConfigRoutes, registerMediaSourceRoutes } from './http/media-sources'
import { registerMemberRoutes } from './http/members'
import { registerMemberMetadataRoutes, registerMetadataRoutes } from './http/metadata'
import { requireAdminMiddleware, requireAuthMiddleware } from './http/middleware'
import { registerMusicRoutes } from './http/music'
import { registerPublicMusicDownloadRoutes } from './http/music-downloads'
import { registerMusicLibraryRoutes } from './http/music-library'
import { registerMusicSourceRoutes } from './http/music-sources'
import { registerNodeTaskRoutes } from './http/node-tasks'
import { registerMemberNotificationRoutes, registerNotificationRoutes } from './http/notifications'
import { registerNovelRoutes } from './http/novels'
import { registerPlaybackRoutes } from './http/playback'
import { registerPlaylistRoutes } from './http/playlists'
import { logRequestFailure, normalizeProblemMiddleware, problem, requestBoundaryMiddleware } from './http/protocol'
import { registerRequestRoutes } from './http/requests'
import { registerPublicContractRoutes, registerResourceApiRoutes } from './http/resource-api'
import { registerSearchRoutes } from './http/search'
import { registerStorageScanFileRoutes, registerStorageScanRoutes } from './http/storage-scans'
import { registerStorageRoutes } from './http/storages'
import { registerStremioAddonRoutes, registerStremioSettingsRoutes, stremioCorsMiddleware } from './http/stremio'
import { registerSubscriptionRoutes } from './http/subscriptions'
import { registerSubtitleRoutes } from './http/subtitles'
import { registerTorrentRoutes } from './http/torrents'
import { ManagedDownloaderError } from './usecases/downloaders'
import { ProRequiredError } from './usecases/editions'
import { noteMetadataBusy } from './usecases/metadata-cooldown'
import { StaleWriteError } from './usecases/ports'
import {
  MetadataBusyError,
  ResourceConflictError,
  ResourceNotFoundError,
  ResourceUnavailableError,
  ResourceUpstreamError,
} from './usecases/resource-errors'
import { ZpanAuthorizationError } from './usecases/zpan-authorization'

const app = new Hono<AppEnv>()

app.use('*', requestBoundaryMiddleware)
app.use('*', normalizeProblemMiddleware)
const withDependencies: MiddlewareHandler<AppEnv> = async (c, next) => {
  let execution: { waitUntil(promise: Promise<unknown>): void } | undefined
  try {
    execution = c.executionCtx
  } catch {
    // Direct HTTP tests also call the app without a Worker execution context.
  }
  c.set('deps', createDeps(c.env, c.get('trace'), execution && ((work) => execution.waitUntil(work()))))
  await next()
}
app.use('/auth/*', withDependencies)
registerIdentityRoutes(app)

const routes = new Hono<AppEnv>()
routes.get('/', (c) => c.json({ resource: c.req.url, openapi: `${new URL(c.req.url).origin}/api/openapi.json` }))
routes.get('/health', (c) => c.json({ ok: true, name: 'airkino' }))
registerPublicContractRoutes(routes)
routes.use('*', withDependencies)
registerPublicMusicDownloadRoutes(routes)
registerPublicLocalDownloadRoutes(routes)
registerPublicDownloaderSessionRoutes(routes)
registerDownloadUploadRoutes(routes)
registerStreamPieceRoutes(routes)
registerPublicPlayRoutes(routes)
routes.use('*', requireAuthMiddleware)
routes.use('/indexers/*', requireAdminMiddleware)
routes.use('/indexers', requireAdminMiddleware)
routes.use('/indexer-activity', requireAdminMiddleware)
routes.use('/music-sources', requireAdminMiddleware)
routes.use('/music-sources/*', requireAdminMiddleware)
routes.use('/music-source-platforms', requireAdminMiddleware)
routes.use('/music-source-sign-ins', requireAdminMiddleware)
routes.use('/music-source-sign-ins/*', requireAdminMiddleware)
routes.use('/fulfilment-rules', requireAdminMiddleware)
routes.use('/fulfilment-rules/*', requireAdminMiddleware)
routes.use('/never-get', requireAdminMiddleware)
routes.use('/never-get/*', requireAdminMiddleware)
routes.use('/request-policies/*', requireAdminMiddleware)
routes.use('/members', requireAdminMiddleware)
routes.use('/members/*', requireAdminMiddleware)
routes.use('/media-sources', requireAdminMiddleware)
routes.use('/media-sources/*', requireAdminMiddleware)
routes.use('/metadata/*', requireAdminMiddleware)
routes.use('/notifications/*', requireAdminMiddleware)
const catalog = new Hono<AppEnv>()
registerResourceApiRoutes(catalog)
registerMediaRoutes(catalog)
registerBookRoutes(catalog)
registerMusicRoutes(catalog)
registerNovelRoutes(catalog)
routes.route('/catalog', catalog)
registerSearchRoutes(routes)
registerChartRoutes(routes)
registerMusicLibraryRoutes(routes)
registerBookLibraryRoutes(routes)
registerSubscriptionRoutes(routes)
registerBookCoverRoutes(routes)
registerConnectorRoutes(routes)
registerImportListRoutes(routes)
registerIndexerRoutes(routes)
registerMusicSourceRoutes(routes)
registerTorrentRoutes(routes)
registerLibraryRoutes(routes)
registerCollectionRoutes(routes)
registerPlaylistRoutes(routes)
registerConfigRoutes(routes)
registerMediaSourceRoutes(routes)
registerMetadataRoutes(routes)
registerMemberMetadataRoutes(routes)
registerSubtitleRoutes(routes)
registerNotificationRoutes(routes)
registerMemberNotificationRoutes(routes)
registerDownloaderRoutes(routes)
registerLicenseRoutes(routes)
registerInstanceSettingsRoutes(routes)
registerStorageRoutes(routes)
registerDownloadRoutes(routes)
registerNodeTaskRoutes(routes)
registerDownloadStreamRoutes(routes)
registerRequestRoutes(routes)
registerFulfilmentRoutes(routes)
registerMemberRoutes(routes)
registerMediaFileRoutes(routes)
registerAvailabilityRoutes(routes)
registerPlaybackRoutes(routes)
registerAccountRoutes(routes)
registerAppPasswordRoutes(routes)
registerBackgroundTaskRoutes(routes)
registerStorageScanRoutes(routes)
registerStorageScanFileRoutes(routes)
registerStremioSettingsRoutes(routes)
registerLiveRoutes(routes)

app.route('/api', routes)

const stremio = new Hono<AppEnv>()
stremio.use('*', stremioCorsMiddleware)
stremio.use('*', withDependencies)
registerStremioAddonRoutes(stremio)
app.route('/stremio', stremio)
app.notFound((c) => problem(c, 404, 'not-found', 'Resource not found'))
app.onError(async (error, c) => {
  if (error instanceof MetadataBusyError) {
    await noteMetadataBusy(c.get('deps'), error, Date.now()).catch((cause: unknown) =>
      console.warn(`AirMeta busy signal could not be recorded: ${String(cause)}`),
    )
    const response = problem(
      c,
      503,
      'metadata-busy',
      'The metadata service is busy',
      'Metadata is busy right now; try again shortly.',
      { retryAfter: error.retryAfterSeconds },
    )
    response.headers.set('Retry-After', String(error.retryAfterSeconds))
    return response
  }
  if (error instanceof ProRequiredError) {
    const { requirement } = error
    return problem(
      c,
      403,
      PRO_REQUIRED_PROBLEM,
      'Airkino Pro is required',
      error.message,
      requirement.kind === 'limit'
        ? { limit: requirement.limit, max: COMMUNITY_LIMITS[requirement.limit] }
        : { feature: requirement.feature },
    )
  }
  if (error instanceof ManagedDownloaderError) {
    return problem(c, 403, 'managed-downloader', 'The downloader is managed by the license', error.message)
  }
  if (error instanceof ZpanAuthorizationError) {
    return problem(c, 422, 'zpan-authorization', 'The ZPan authorization is not usable', error.message)
  }
  if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', error.message)
  if (error instanceof ResourceConflictError) return problem(c, 409, 'resource-conflict', error.message)
  if (error instanceof ResourceUnavailableError) return problem(c, 503, 'resource-unavailable', error.message)
  if (error instanceof ResourceUpstreamError)
    return problem(c, 502, 'upstream-unavailable', 'The upstream service is unavailable')
  const status = error instanceof StaleWriteError ? 412 : 500
  logRequestFailure(error, c, status)
  if (error instanceof StaleWriteError) {
    return problem(c, 412, 'precondition-failed', 'Precondition failed', error.message)
  }
  return problem(c, 500, 'internal-error', 'The request could not be completed')
})

export type AppType = typeof app
export { app }
