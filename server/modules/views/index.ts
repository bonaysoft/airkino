// The views module (ADR 0025, decision 9): what a screen or a client is shown from several
// modules. The home page, charts, search, the calendar, a work's pages, Stremio's catalogue and
// streams, Admin › Downloads › Tasks, the members page, the edition summary, the live events sent
// to open pages, and the sweep of works nothing needs. It uses every module, keeps no table, and
// no module imports it. Its routes read; a write goes to the module that owns the data.

export {
  availabilityRoutes,
  bookCoverRoutes,
  bookPageRoutes,
  calendarRoutes,
  catalogRoutes,
  chartRoutes,
  editionRoutes,
  memberRoutes,
  musicPageRoutes,
  nodeTaskRoutes,
  searchRoutes,
  stremioAddonRoutes,
  stremioSettingsRoutes,
} from './http/routes'
export { signInBackdropRoutes } from './http/sign-in-backdrops'
export { stremioCorsMiddleware } from './http/stremio'
export { chartDefinitions } from './usecases/charts'
export type { Deps as ViewsDeps } from './usecases/deps'
export { getEditionSummary } from './usecases/edition'
export { sweepUnneededWorks } from './usecases/item-sweep'
export {
  announceRequestChanged,
  withLiveDownloaders,
  withLiveDownloads,
  withLiveJobs,
  withLiveRequests,
} from './usecases/live-events'
