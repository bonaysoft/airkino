// The platform routes, each group its own app so `app.ts` mounts it where it registered it before.
import { Hono } from 'hono'
import { registerBackgroundTaskRoutes } from './background-tasks'
import type { PlatformEnv } from './env'
import { registerInstanceSettingsRoutes } from './instance-settings'
import { registerLicenseRoutes } from './license'
import { registerLiveRoutes } from './live'

function routesOf(register: (routes: Hono<PlatformEnv>) => void): Hono<PlatformEnv> {
  const routes = new Hono<PlatformEnv>()
  register(routes)
  return routes
}

export const backgroundTaskRoutes = routesOf(registerBackgroundTaskRoutes)
export const licenseRoutes = routesOf(registerLicenseRoutes)
export const liveRoutes = routesOf(registerLiveRoutes)
export const instanceSettingsRoutes = routesOf(registerInstanceSettingsRoutes)
