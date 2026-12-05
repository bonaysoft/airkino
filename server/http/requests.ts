import { zValidator } from '@hono/zod-validator'
import { cancelDownload } from '@server/usecases/downloads'
import {
  BookProviderError,
  IndexerNotConfiguredError,
  IndexerSearchError,
  MusicProviderError,
  REQUEST_LIST_GROUPS,
  type RequestRecord,
} from '@server/usecases/ports'
import {
  fulfilWithRelease,
  getFulfilmentRules,
  retryFulfilment,
  scheduleFulfilment,
  searchRequestReleases,
} from '@server/usecases/request-fulfilment'
import { requestItem } from '@server/usecases/request-items'
import {
  approveRequest,
  cancelRequest,
  getOwnRequestPolicy,
  getRequest,
  listRequests,
  type RequestActor,
  RequestAlreadyOpenError,
  RequestForbiddenError,
  RequestItemInvalidError,
  RequestNeverGetError,
  RequestQuotaExceededError,
  RequestStateConflictError,
  rejectRequest,
  requestKind,
  requestStage,
  setRequestFollow,
  withdrawRequest,
} from '@server/usecases/requests'
import { ResourceConflictError, ResourceNotFoundError } from '@server/usecases/resource-errors'
import { judgeRelease, releaseFacts, releaseMagnet } from '@shared/fulfilment-rules'
import {
  ARTIST_FOLLOW_SCOPES,
  AUTHOR_FOLLOW_FORMATS,
  BOOK_FORMATS,
  REQUEST_STATUSES,
  type RequestQuotaProblem,
} from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { pageRepresentation, problem, setPageLinks } from './protocol'

const requestParamsSchema = z.object({ requestId: z.string().uuid() })
const listQuerySchema = z
  .object({
    status: z.enum(REQUEST_STATUSES).optional(),
    group: z.enum(REQUEST_LIST_GROUPS).optional(),
    requestedByUserId: z.string().trim().min(1).max(200).optional(),
    include: z.literal('download').optional(),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
const createSchema = z
  .object({
    mediaKey: z.string().trim().min(1).max(300),
    seasonNumber: z.number().int().min(0).max(1000).optional(),
    follow: z.boolean().optional(),
    followScope: z.enum(ARTIST_FOLLOW_SCOPES).optional(),
    followFormat: z.enum(AUTHOR_FOLLOW_FORMATS).optional(),
    bookFormat: z.enum(BOOK_FORMATS).optional(),
  })
  .strict()
const followSchema = z.object({ follow: z.boolean() }).strict()
const fulfilmentSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    magnetUrl: z.string().trim().startsWith('magnet:').max(4000).nullable().optional(),
    infoHash: z
      .string()
      .trim()
      .regex(/^[0-9a-fA-F]{40}$/)
      .nullable()
      .optional(),
    indexer: z.string().trim().max(200).nullable().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.magnetUrl || value.infoHash), 'A magnet link or info hash is required.')
const rejectionSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict()
const includeSchema = z.object({ include: z.literal('download').optional() }).strict()

export function registerRequestRoutes(routes: Hono<AppEnv>) {
  // The caller's own policy, so Get it can say whether a request starts at once or what quota is left.
  routes.get('/request-policy', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getOwnRequestPolicy(c.get('deps'), actor(c), Date.now()))
  })

  routes.get('/requests', zValidator('query', listQuerySchema), async (c) => {
    const { include, ...input } = c.req.valid('query')
    try {
      const result = await listRequests(c.get('deps'), actor(c), input)
      setPageLinks(c, input, result.total)
      return c.json(
        pageRepresentation(
          result.items.map((item) => requestRepresentation(c, item, include === 'download')),
          input.page,
          input.pageSize,
          result.total,
        ),
      )
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.post('/requests', zValidator('json', createSchema), async (c) => {
    try {
      const item = await requestItem(c.get('deps'), actor(c), c.req.valid('json'), acceptLanguage(c))
      if (item.status === 'approved') await scheduleFulfilment(c.get('deps'), c.env, item.id)
      c.header('Location', requestHref(c, item.id))
      return c.json(requestRepresentation(c, item, false), 201)
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.get(
    '/requests/:requestId',
    zValidator('param', requestParamsSchema),
    zValidator('query', includeSchema),
    async (c) => {
      try {
        const item = await getRequest(c.get('deps'), actor(c), c.req.valid('param').requestId)
        return c.json(requestRepresentation(c, item, c.req.valid('query').include === 'download'))
      } catch (error) {
        return requestError(c, error)
      }
    },
  )

  routes.delete('/requests/:requestId', zValidator('param', requestParamsSchema), async (c) => {
    try {
      await withdrawRequest(c.get('deps'), actor(c), c.req.valid('param').requestId)
      return c.body(null, 204)
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.put('/requests/:requestId/approval', zValidator('param', requestParamsSchema), async (c) => {
    try {
      const item = await approveRequest(c.get('deps'), actor(c), c.req.valid('param').requestId)
      if (!item.downloadId) await scheduleFulfilment(c.get('deps'), c.env, item.id)
      return c.json(requestRepresentation(c, item, false))
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.put(
    '/requests/:requestId/rejection',
    zValidator('param', requestParamsSchema),
    zValidator('json', rejectionSchema),
    async (c) => {
      try {
        const reason = c.req.valid('json').reason || null
        const item = await rejectRequest(c.get('deps'), actor(c), c.req.valid('param').requestId, reason)
        return c.json(requestRepresentation(c, item, false))
      } catch (error) {
        return requestError(c, error)
      }
    },
  )

  // G5: a downloading request is cancelled, which stops its download and withdraws it.
  routes.put('/requests/:requestId/cancellation', zValidator('param', requestParamsSchema), async (c) => {
    try {
      const deps = c.get('deps')
      await cancelRequest(deps, actor(c), c.req.valid('param').requestId, (ownerId, downloadId) =>
        cancelDownload(deps, c.env, ownerId, downloadId),
      )
      return c.body(null, 204)
    } catch (error) {
      return requestError(c, error)
    }
  })

  // Search again now, instead of waiting for the next scheduled search.
  routes.post('/requests/:requestId/searches', zValidator('param', requestParamsSchema), async (c) => {
    try {
      const item = await retryFulfilment(c.get('deps'), c.env, actor(c), c.req.valid('param').requestId)
      return c.json(requestRepresentation(c, item, true), 202)
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.put(
    '/requests/:requestId/follow',
    zValidator('param', requestParamsSchema),
    zValidator('json', followSchema),
    async (c) => {
      try {
        const deps = c.get('deps')
        const id = c.req.valid('param').requestId
        const item = await setRequestFollow(deps, actor(c), id, c.req.valid('json').follow)
        if (item.follow && item.status !== 'pending') await scheduleFulfilment(deps, c.env, id)
        return c.json(requestRepresentation(c, (await deps.requestsRepo.get(id)) ?? item, true))
      } catch (error) {
        return requestError(c, error)
      }
    },
  )

  // The releases an administrator can pick from, judged by the fulfilment rules.
  routes.get('/requests/:requestId/releases', zValidator('param', requestParamsSchema), async (c) => {
    try {
      const deps = c.get('deps')
      const found = await searchRequestReleases(deps, actor(c), c.req.valid('param').requestId)
      const rules = await getFulfilmentRules(deps)
      c.header('Cache-Control', 'private, no-store')
      return c.json({
        items: found.releases.map((release) => {
          const verdict = judgeRelease(rules, found.target, release)
          const magnet = releaseMagnet(release)
          return {
            id: release.id,
            title: release.title,
            magnetUrl: magnet?.uri ?? null,
            infoHash: magnet?.infoHash ?? null,
            ...releaseFacts(release),
            accepted: verdict.accepted,
            rejection: verdict.reason,
            browserPlayable: verdict.browserPlayable,
          }
        }),
      })
    } catch (error) {
      return requestError(c, error)
    }
  })

  routes.put(
    '/requests/:requestId/fulfilment',
    zValidator('param', requestParamsSchema),
    zValidator('json', fulfilmentSchema),
    async (c) => {
      try {
        const item = await fulfilWithRelease(
          c.get('deps'),
          c.env,
          actor(c),
          c.req.valid('param').requestId,
          c.req.valid('json'),
        )
        return c.json(requestRepresentation(c, item, true))
      } catch (error) {
        return requestError(c, error)
      }
    },
  )
}

function actor(c: Context<AppEnv>): RequestActor {
  const principal = c.get('principal')
  return { userId: principal.userId, isAdmin: principal.role === 'admin' }
}

function acceptLanguage(c: Context<AppEnv>): string | undefined {
  const value = c.req.header('Accept-Language')?.split(',', 1)[0]?.split(';', 1)[0]?.trim()
  return value && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : undefined
}

function requestHref(c: Context<AppEnv>, id: string) {
  return `${new URL(c.req.url).origin}/api/requests/${id}`
}

export function requestRepresentation(c: Context<AppEnv>, item: RequestRecord, includeDownload: boolean) {
  const self = requestHref(c, item.id)
  return {
    id: item.id,
    mediaKey: item.mediaKey,
    kind: requestKind(item.mediaKey),
    seasonNumber: item.seasonNumber,
    bookFormat: item.bookFormat,
    title: item.display.title,
    year: item.display.year,
    imageUrl: item.display.imageUrl,
    status: item.status,
    stage: requestStage(item),
    rejectionReason: item.rejectionReason,
    requester: { id: item.requestedByUserId, name: item.requesterName },
    ...(includeDownload ? { download: item.download } : {}),
    follow: item.follow,
    followScope: item.followScope,
    followFormat: item.followFormat,
    fulfilmentMessage: item.fulfilmentMessage,
    fulfilmentDetail: item.fulfilmentDetail,
    nextSearchAt: item.nextSearchAt === null ? null : new Date(item.nextSearchAt).toISOString(),
    nextAirDate: item.nextAirDate,
    ...(c.get('principal').role === 'admin'
      ? { release: item.release ? { title: item.release.title, grade: item.release.grade } : null }
      : {}),
    createdAt: new Date(item.createdAt).toISOString(),
    updatedAt: new Date(item.updatedAt).toISOString(),
    links: {
      self,
      approval: `${self}/approval`,
      rejection: `${self}/rejection`,
      ...(item.downloadId ? { download: `${new URL(c.req.url).origin}/api/downloads/${item.downloadId}` } : {}),
    },
  }
}

function requestError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof RequestItemInvalidError) {
    return problem(c, 422, 'request-item-invalid', 'The item cannot be requested', error.message)
  }
  if (error instanceof RequestAlreadyOpenError) {
    return problem(c, 409, 'request-already-open', 'The item already has an open request', error.message)
  }
  if (error instanceof RequestStateConflictError) {
    return problem(c, 409, 'request-state-conflict', 'The request is not in a state that allows this', error.message)
  }
  if (error instanceof RequestNeverGetError) {
    return problem(c, 422, 'request-never-get', 'The item is never fetched', error.message)
  }
  if (error instanceof RequestQuotaExceededError) {
    if (error.retryAt) c.header('Retry-After', String(Math.max(1, Math.ceil((error.retryAt - Date.now()) / 1000))))
    const extensions: RequestQuotaProblem = {
      kind: error.kind,
      limit: error.limit,
      retryAt: error.retryAt ? new Date(error.retryAt).toISOString() : null,
    }
    return problem(c, 429, 'request-quota-exceeded', 'The weekly request quota is used up', error.message, extensions)
  }
  if (error instanceof RequestForbiddenError) return problem(c, 403, 'forbidden', 'Authorization denied', error.message)
  if (error instanceof IndexerNotConfiguredError) {
    return problem(c, 409, 'indexer-not-configured', 'No indexer is enabled', error.message)
  }
  if (error instanceof IndexerSearchError) {
    return problem(c, 502, 'indexer-search-failed', 'The indexers could not be searched', error.message)
  }
  if (error instanceof ResourceConflictError) {
    return problem(c, 409, 'request-state-conflict', 'The request is not in a state that allows this', error.message)
  }
  if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', 'Resource not found', error.message)
  if ((error instanceof BookProviderError || error instanceof MusicProviderError) && error.status === 404) {
    return problem(c, 404, 'not-found', 'Resource not found', 'The requested item was not found.')
  }
  throw error
}
