// The discovery module (ADR 0024): the pages that compose what the modules before it hold, the
// home page, charts, search, the calendar, a work's pages, Stremio's catalogue and streams, and
// Admin › Downloads › Tasks. It keeps no table of its own and no module imports it.

export {
  availabilityRoutes,
  bookCoverRoutes,
  bookPageRoutes,
  calendarRoutes,
  catalogRoutes,
  chartRoutes,
  musicPageRoutes,
  nodeTaskRoutes,
  searchRoutes,
  stremioAddonRoutes,
  stremioSettingsRoutes,
} from './http/routes'
export { stremioCorsMiddleware } from './http/stremio'
export { chartDefinitions } from './usecases/charts'
export type { Deps as DiscoveryDeps } from './usecases/deps'
export { editionUsage } from './usecases/limit-usage'
