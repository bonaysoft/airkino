import { zValidator } from '@hono/zod-validator'
import { BookProviderError, MusicProviderError, type RequestRecord } from '@server/usecases/ports'
import {
  approveRequest,
  createRequest,
  getRequest,
  listRequests,
  type RequestActor,
  RequestAlreadyOpenError,
  RequestForbiddenError,
  RequestItemInvalidError,
  RequestStateConflictError,
  rejectRequest,
  requestKind,
  withdrawRequest,
} from '@server/usecases/requests'
import { ResourceNotFoundError } from '@server/usecases/resource-errors'
import { REQUEST_STATUSES } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { pageRepresentation, problem, setPageLinks } from './protocol'

const requestParamsSchema = z.object({ requestId: z.string().uuid() })
const listQuerySchema = z
  .object({
    status: z.enum(REQUEST_STATUSES).optional(),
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
  })
  .strict()
const rejectionSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict()
const includeSchema = z.object({ include: z.literal('download').optional() }).strict()

export function registerRequestRoutes(routes: Hono<AppEnv>) {
  routes.get('/requests', zValidator('query', listQuerySchema), async (c) => {
    const { include, ...input } = c.req.valid('query')
    try {
      const result = await listRequests(c.get('deps'), actor(c), input)
      setPageLinks(c, input, result.total)
      return c.json(
        pageRepresentation(
          result.items.map((item) => representation(c, item, include === 'download')),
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
      const item = await createRequest(c.get('deps'), actor(c), c.req.valid('json'), acceptLanguage(c))
      c.header('Location', requestHref(c, item.id))
      return c.json(representation(c, item, false), 201)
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
        return c.json(representation(c, item, c.req.valid('query').include === 'download'))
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
      return c.json(representation(c, item, false))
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
        return c.json(representation(c, item, false))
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

function representation(c: Context<AppEnv>, item: RequestRecord, includeDownload: boolean) {
  const self = requestHref(c, item.id)
  return {
    id: item.id,
    mediaKey: item.mediaKey,
    kind: requestKind(item.mediaKey),
    seasonNumber: item.seasonNumber,
    title: item.display.title,
    year: item.display.year,
    imageUrl: item.display.imageUrl,
    status: item.status,
    rejectionReason: item.rejectionReason,
    requester: { id: item.requestedByUserId, name: item.requesterName },
    ...(includeDownload ? { download: item.download } : {}),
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
  if (error instanceof RequestForbiddenError) return problem(c, 403, 'forbidden', 'Authorization denied', error.message)
  if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', 'Resource not found', error.message)
  if ((error instanceof BookProviderError || error instanceof MusicProviderError) && error.status === 404) {
    return problem(c, 404, 'not-found', 'Resource not found', 'The requested item was not found.')
  }
  throw error
}
