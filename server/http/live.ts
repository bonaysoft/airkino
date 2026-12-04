import { LIVE_HUB_NAME } from '@server/durable-objects/live-hub'
import type { Hono } from 'hono'
import type { AppEnv } from './context'
import { isAdministrator } from './middleware'
import { problem } from './protocol'

export function registerLiveRoutes(routes: Hono<AppEnv>) {
  /** The signed-in browser's one connection for pushed changes (shared `LiveEvent`). */
  routes.get('/live', async (c) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return problem(c, 426, 'upgrade-required', 'WebSocket upgrade is required')
    }
    if (!c.env.LIVE_HUB) return problem(c, 503, 'resource-unavailable', 'LiveHub Durable Object is not configured')

    const headers = new Headers(c.req.raw.headers)
    headers.delete('Cookie')
    headers.delete('Authorization')
    headers.set('X-Airkino-Live-Audience', isAdministrator(c) ? 'admins' : 'members')
    const stub = c.env.LIVE_HUB.get(c.env.LIVE_HUB.idFromName(LIVE_HUB_NAME))
    return stub.fetch(new Request('https://live-hub.internal/connect', { method: 'GET', headers }))
  })
}
