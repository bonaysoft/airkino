// The platform module: what every other module stands on. The site's settings, the sealing of
// secrets, jobs with the queue that wakes them, leases, and the edition with the license synced
// from the cloud (ADR 0024). What the edition counts belongs to other modules: each passes its own
// count, and views composes the summary of them all. The hosted downloader a sync provisions is
// acquisition's, which subscribes to `license.synced`.

export {
  ConnectorCredentialsUnreadableError,
  decryptConnectorPayload,
  encryptConnectorPayload,
  validateConnectorCredentialsSecret,
} from './domain/connector-credentials'
export type { PlatformRouteDeps } from './http/env'
export { backgroundTaskRoutes, instanceSettingsRoutes, licenseRoutes, liveRoutes } from './http/routes'
export {
  CloudRefusedError,
  type Events,
  type HostedAttach,
  type HostedTaskRef,
  type HostedUsageRecord,
  type InstanceKey,
  type Job,
  type Leases,
  type Licensing,
  type LiveAudience,
  type LiveEventsGateway,
  type Platform,
  type SecretSealer,
  type SiteSettings,
} from './ports'
export { createMemorySiteSettings } from './testing'
export {
  type BackgroundTaskMode,
  type BackgroundTaskStep,
  backgroundTaskFailed,
  backgroundTaskHandler,
  FREQUENT_CRON,
  runCronTasks,
} from './usecases/background-tasks'
export {
  assertProFeature,
  assertWithinLimit,
  type EditionCounts,
  getEditionSummary,
  isPro,
  ProRequiredError,
} from './usecases/editions'
export { createEvents, defineEvent, type EventSubscribers, eventDeliveryHandler, on } from './usecases/events'
export {
  dispatchJob,
  enqueueJob,
  type JobHandler,
  type JobHandlers,
  type JobMessage,
  type JobOutcome,
  latestJob,
  recoverJobs,
  runJob,
} from './usecases/jobs'
export {
  attachHostedDownload,
  licenseSynced,
  noteHostedFailure,
  noteHostedRefusal,
  readInstanceIdentity,
  syncLicense,
} from './usecases/license'
export { announcing, membersListening, publishLive, resetLiveListeners } from './usecases/live-events'
export { adoptSiteOrigin, resolveRuntime } from './usecases/runtime'
