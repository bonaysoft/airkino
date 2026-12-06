// The requests module (ADR 0024): what members ask the library to hold. A request names one item
// of the catalog; the downloads that fetch for it name it back. It assembles the media kinds from
// each module's face of them (`usecases/kinds`). Its other use cases and routes still live in
// `server/usecases/` and `server/http/` while the code they call is cut into modules.
import type { RequestsRepo } from './ports'

export * from './errors'
export { bookFormatOf, releaseGrade, requestKindOf } from './items'
export type * from './ports'
export { createMemoryRequestRows, createMemoryRequestsRepo, type MemoryRequestRows } from './testing'
export * from './usecases/kinds'
export { createRequestsRepo } from './usecases/requests-repo'

/** What the requests module gives the rest of the server. */
export interface Requests {
  requestsRepo: RequestsRepo
}
export { requestRepresentation } from './http/requests'
export { fulfilmentRuleRoutes, memberRoutes, requestRoutes } from './http/routes'
export type { Deps as RequestsDeps } from './usecases/deps'
export { downloadEventsOf, downloadRequestsOf } from './usecases/fulfilment-ports'
export { withLiveDownloaders, withLiveDownloads, withLiveJobs, withLiveRequests } from './usecases/live-events'
export { checkInstanceHealth, notifyDownloadFailed } from './usecases/notifications'
export {
  fulfilDueRequests,
  fulfilRequest,
  getFulfilmentRules,
  type RequestFulfilmentMessage,
} from './usecases/request-fulfilment'
export { createRequest, requestStage } from './usecases/requests'
