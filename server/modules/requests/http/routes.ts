// The requests routes, each group its own app so `app.ts` mounts it where it registered it before.
import { Hono } from 'hono'
import type { RequestsEnv } from './env'
import { registerFulfilmentRoutes } from './fulfilment-rules'
import { registerMemberRoutes } from './members'
import { registerRequestDownloadRoutes } from './request-downloads'
import { registerRequestRoutes } from './requests'

function routesOf(register: (routes: Hono<RequestsEnv>) => void): Hono<RequestsEnv> {
  const routes = new Hono<RequestsEnv>()
  register(routes)
  return routes
}

export const requestRoutes = routesOf(registerRequestRoutes)
export const fulfilmentRuleRoutes = routesOf(registerFulfilmentRoutes)
export const memberRoutes = routesOf(registerMemberRoutes)
/** `POST /downloads` for a request, mounted before acquisition's. */
export const requestDownloadRoutes = routesOf(registerRequestDownloadRoutes)
