import { requireAdminMiddleware } from '@server/kernel/http'
import { APP_COMMIT, APP_VERSION } from '@shared/version'
import type { Hono } from 'hono'
import { getInstanceVersion } from '../usecases/version'
import type { PlatformEnv } from './env'

export function registerVersionRoutes(routes: Hono<PlatformEnv>) {
  routes.get('/version', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, max-age=300')
    const current = c.env.APP_VERSION?.trim() || APP_VERSION
    return c.json(await getInstanceVersion(c.get('deps'), current, APP_COMMIT))
  })
}
