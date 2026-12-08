import { requireAdminMiddleware } from '@server/kernel/http'
import type { Hono } from 'hono'
import { getOnboardingStatus } from '../usecases/onboarding'
import type { ViewsEnv } from './env'

export function registerOnboardingRoutes(routes: Hono<ViewsEnv>) {
  routes.get('/onboarding', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getOnboardingStatus(c.get('deps')))
  })
}
