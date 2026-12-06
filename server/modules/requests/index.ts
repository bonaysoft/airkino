// The requests module (ADR 0024): what members ask the library to hold. A request names one item
// of the catalog; the downloads that fetch for it name it back. It gives each media kind's requests
// face (`usecases/kinds`); `composition.ts` assembles the three faces (ADR 0025, decision 10).
import type { RequestsRepo } from './ports'

export { monthStart } from './domain/request-quota'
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
export { fulfilmentRuleRoutes, requestDownloadRoutes, requestRoutes } from './http/routes'
export type { Deps as RequestsDeps } from './usecases/deps'
export { announceRequestChanged } from './usecases/live-events'
export { checkInstanceHealth, notifyDownloadFailed } from './usecases/notifications'
export {
  completeRequestOfFiledFile,
  fulfilDueRequests,
  fulfilRequest,
  getFulfilmentRules,
  type RequestFulfilmentMessage,
  settleRequestForDownload,
} from './usecases/request-fulfilment'
export { changeRequestPolicy, type RequestPolicyPatch } from './usecases/request-policy'
export {
  createRequest,
  requestStage,
  requestWithdrawn,
  retellWithdrawals,
  withdrawRequestsOfSubscription,
} from './usecases/requests'
