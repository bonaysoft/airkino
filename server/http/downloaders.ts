import { zValidator } from '@hono/zod-validator'
import {
  authenticateDownloaderSession,
  checkDownloaderHealth,
  createDownloader,
  deleteDownloader,
  getDownloader,
  getDownloaderChoice,
  issueDownloaderToken,
  listDownloaderChoices,
  listDownloaders,
  updateDownloader,
} from '@server/usecases/downloaders'
import { DOWNLOADER_KINDS } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { isAdministrator, requireAdminMiddleware } from './middleware'
import { problem, requireMergePatch } from './protocol'
import { idParamsSchema } from './schemas'

const downloaderIdParamsSchema = z.object({ downloaderId: z.string().uuid() })

const downloaderSchema = z
  .object({
    description: z.string().trim().optional(),
    kind: z.enum(DOWNLOADER_KINDS),
    endpoint: z.string().trim().optional(),
    credentials: z.record(z.string(), z.string()).default({}),
    options: z.record(z.string(), z.string()).default({}),
    enabled: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'airkino_agent' || value.kind === 'airkino_cloud') {
      if (value.endpoint && !isValidUrl(value.endpoint)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endpoint'], message: 'Invalid URL' })
      }
      return
    }
    if (!value.endpoint || !isValidUrl(value.endpoint)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endpoint'], message: 'Valid endpoint URL is required.' })
    }
  })

const downloaderPatchSchema = z
  .object({
    description: z.string().trim().nullable().optional(),
    kind: z.enum(DOWNLOADER_KINDS).optional(),
    endpoint: z.string().trim().optional(),
    credentials: z.record(z.string(), z.string().nullable()).nullable().optional(),
    options: z.record(z.string(), z.string().nullable()).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0)

export function registerPublicDownloaderSessionRoutes(routes: Hono<AppEnv>) {
  routes.get('/downloaders/:downloaderId/session', async (c) => {
    const params = downloaderIdParamsSchema.safeParse(c.req.param())
    if (!params.success) return problem(c, 422, 'validation-error', 'Invalid downloaderId')

    const authHeader = c.req.header('Authorization') ?? ''
    const match = authHeader.match(/^Bearer\s+(.+)$/iu)
    if (!match?.[1]) {
      c.header('WWW-Authenticate', 'Bearer realm="airkino-agent"')
      return problem(c, 401, 'authentication-required', 'Agent bearer token is required')
    }

    const session = await authenticateDownloaderSession(c.get('deps'), params.data.downloaderId, match[1])
    if (!session) {
      c.header('WWW-Authenticate', 'Bearer realm="airkino-agent", error="invalid_token"')
      return problem(c, 401, 'invalid-token', 'Agent bearer token is invalid or downloader is disabled')
    }

    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return problem(c, 426, 'upgrade-required', 'WebSocket upgrade is required')
    }

    if (!c.env.DOWNLOADER_HUB) {
      return problem(c, 503, 'resource-unavailable', 'DownloaderHub Durable Object is not configured')
    }

    const stub = c.env.DOWNLOADER_HUB.get(c.env.DOWNLOADER_HUB.idFromName(session.downloaderId))
    const headers = new Headers(c.req.raw.headers)
    headers.set('X-Airkino-Downloader-Id', session.downloaderId)
    return stub.fetch(new Request('https://downloader-hub.internal/session', { method: 'GET', headers }))
  })
}

export function registerDownloaderRoutes(routes: Hono<AppEnv>) {
  routes.get('/downloaders', async (c) => {
    const deps = c.get('deps')
    const items = isAdministrator(c) ? await listDownloaders(deps) : await listDownloaderChoices(deps)
    return c.json({ items })
  })

  routes.get('/downloaders/:id', zValidator('param', idParamsSchema), async (c) => {
    const { id } = c.req.valid('param')
    const deps = c.get('deps')
    const item = isAdministrator(c) ? await getDownloader(deps, id) : await getDownloaderChoice(deps, id)
    if (!item) return c.json({ error: 'Downloader not found.' }, 404)
    return c.json(item)
  })

  routes.post('/downloaders', requireAdminMiddleware, zValidator('json', downloaderSchema), async (c) => {
    const data = c.req.valid('json')
    const item = await createDownloader(c.get('deps'), {
      ...data,
      endpoint: data.endpoint ?? '',
    })
    c.header('Location', `/api/downloaders/${item.id}`)
    return c.json(item, 201)
  })

  routes.patch(
    '/downloaders/:id',
    requireAdminMiddleware,
    zValidator('param', idParamsSchema),
    zValidator('json', downloaderPatchSchema),
    async (c) => {
      const unsupported = requireMergePatch(c)
      if (unsupported) return unsupported
      const { id } = c.req.valid('param')
      const item = await updateDownloader(c.get('deps'), id, c.req.valid('json'))
      if (!item) return c.json({ error: 'Downloader not found.' }, 404)
      return c.json(item)
    },
  )

  routes.delete('/downloaders/:id', requireAdminMiddleware, zValidator('param', idParamsSchema), async (c) => {
    const { id } = c.req.valid('param')
    const deleted = await deleteDownloader(c.get('deps'), id)
    if (!deleted) return c.json({ error: 'Downloader not found.' }, 404)
    return c.body(null, 204)
  })

  routes.get('/downloaders/:id/health', requireAdminMiddleware, zValidator('param', idParamsSchema), async (c) => {
    const health = await checkDownloaderHealth(c.get('deps'), c.req.valid('param').id)
    if (!health) return c.json({ error: 'Connection not found.' }, 404)
    c.header('Cache-Control', 'private, no-store')
    return c.json(health)
  })

  routes.post(
    '/downloaders/:downloaderId/tokens',
    requireAdminMiddleware,
    zValidator('param', downloaderIdParamsSchema),
    async (c) => {
      const { downloaderId } = c.req.valid('param')
      const created = await issueDownloaderToken(c.get('deps'), downloaderId, new URL(c.req.url).origin)
      c.header('Location', `${new URL(c.req.url).origin}/api/downloaders/${downloaderId}/tokens/${created.id}`)
      c.header('Cache-Control', 'private, no-store')
      return c.json(created, 201)
    },
  )
}

function isValidUrl(value: string): boolean {
  try {
    new URL(value)
    return true
  } catch {
    return false
  }
}
