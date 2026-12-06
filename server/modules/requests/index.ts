// The requests module (ADR 0024): what members ask the library to hold. A request names one item
// of the catalog; the downloads that fetch for it name it back. It gives each media kind's requests
// face (`usecases/kinds`); `composition.ts` assembles the three faces (ADR 0025, decision 10).

export { monthStart } from './domain/request-quota'
export { RequestAlreadyOpenError, RequestItemInvalidError, RequestQuotaExceededError } from './errors'
export { requestRepresentation } from './http/requests'
export { fulfilmentRuleRoutes, requestDownloadRoutes, requestRoutes } from './http/routes'
export { releaseGrade } from './items'
export type { RequestRecord } from './ports'
export type { Deps as RequestsDeps } from './usecases/deps'
export { type MediaKinds, requestedItem } from './usecases/kinds'
export { createBookRequestKind } from './usecases/kinds/book'
export type { RequestKind, RequestTarget } from './usecases/kinds/kind'
export { createMusicRequestKind } from './usecases/kinds/music'
export { createVideoRequestKind } from './usecases/kinds/video'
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
