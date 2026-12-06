import { requireAdminMiddleware } from '@server/kernel/http'
import type { Hono } from 'hono'
import { getEditionSummary } from '../usecases/edition'
import type { ViewsEnv } from './env'

/** The edition with what counts against each of Community's limits (ADR 0010), for administrators. */
export function registerEditionRoutes(routes: Hono<ViewsEnv>) {
  routes.get('/edition', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getEditionSummary(c.get('deps')))
  })
}
