import { problem } from '@server/kernel/http'
import { createdDownload, downloadProblem } from '@server/modules/acquisition'
import type { Hono } from 'hono'
import { z } from 'zod'
import { startDownloadForRequest } from '../usecases/request-downloads'
import type { RequestsEnv } from './env'

const createSchema = z
  .object({
    resourceRef: z.string().trim().min(1).max(8_000),
    downloaderId: z.string().uuid().optional(),
    storageId: z.string().uuid().optional(),
    requestId: z.string().uuid(),
  })
  .strict()

/**
 * `POST /downloads` with a `requestId`: an administrator fulfils a request with a download. The
 * requests check the request before acquisition starts it (ADR 0025). Mounted before
 * acquisition's `POST /downloads`, which takes every download without a request.
 */
export function registerRequestDownloadRoutes(routes: Hono<RequestsEnv>) {
  routes.post('/downloads', async (c, next) => {
    const body: unknown = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object' || !('requestId' in body)) return next()
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) return problem(c, 422, 'validation-error', 'Request validation failed')
    const { downloaderId, ...input } = parsed.data
    if (downloaderId === undefined) {
      return problem(c, 422, 'validation-error', 'A request is fulfilled with a remote download')
    }
    const key = c.req.header('Idempotency-Key')?.trim()
    if (!key || key.length > 200)
      return problem(c, 400, 'idempotency-key-required', 'Idempotency-Key is required for remote downloads')
    try {
      const principal = c.get('principal')
      const actor = { userId: principal.userId, isAdmin: principal.role === 'admin' }
      const item = await startDownloadForRequest(c.get('deps'), c.env, actor, key, { ...input, downloaderId })
      return createdDownload(c, item)
    } catch (error) {
      return downloadProblem(c, error)
    }
  })
}
