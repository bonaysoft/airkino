// The views routes, each group its own app so `app.ts` mounts it where it registered it before.
import { Hono } from 'hono'
import { registerAvailabilityRoutes } from './availability'
import { registerBookCoverRoutes, registerBookRoutes } from './books'
import { registerResourceApiRoutes } from './catalog-items'
import { registerChartRoutes } from './charts'
import { registerBookPageRoutes, registerCalendarRoutes, registerMusicPageRoutes } from './composed-pages'
import { registerEditionRoutes } from './edition'
import type { ViewsEnv } from './env'
import { registerMediaRoutes } from './media'
import { registerMemberRoutes } from './members'
import { registerMusicRoutes } from './music'
import { registerNodeTaskRoutes } from './node-tasks'
import { registerSearchRoutes } from './search'
import { registerStremioAddonRoutes, registerStremioSettingsRoutes } from './stremio'

function routesOf(register: (routes: Hono<ViewsEnv>) => void): Hono<ViewsEnv> {
  const routes = new Hono<ViewsEnv>()
  register(routes)
  return routes
}

/** The catalog's resources, mounted under /catalog: items, media, books and music. */
export const catalogRoutes = routesOf((routes) => {
  registerResourceApiRoutes(routes)
  registerMediaRoutes(routes)
  registerBookRoutes(routes)
  registerMusicRoutes(routes)
})
export const searchRoutes = routesOf(registerSearchRoutes)
export const chartRoutes = routesOf(registerChartRoutes)
export const musicPageRoutes = routesOf(registerMusicPageRoutes)
export const bookPageRoutes = routesOf(registerBookPageRoutes)
export const bookCoverRoutes = routesOf(registerBookCoverRoutes)
export const calendarRoutes = routesOf(registerCalendarRoutes)
export const availabilityRoutes = routesOf(registerAvailabilityRoutes)
/** Admin › Downloads › Tasks: the downloads with the requests they fetch for. */
export const nodeTaskRoutes = routesOf(registerNodeTaskRoutes)
/** Admin › Users: each member with their request policy, requests and what they are watching. */
export const memberRoutes = routesOf(registerMemberRoutes)
/** Admin › Instance's edition, with every module's count against Community's limits. */
export const editionRoutes = routesOf(registerEditionRoutes)
export const stremioSettingsRoutes = routesOf(registerStremioSettingsRoutes)
/** Stremio's addon, mounted under /stremio behind its own CORS. */
export const stremioAddonRoutes = routesOf(registerStremioAddonRoutes)
