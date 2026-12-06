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
  type Cloud,
  type CloudClaim,
  type CloudRefusal,
  CloudRefusedError,
  type CloudSync,
  CloudUnauthorizedError,
  CloudUnavailableError,
  type DomainEvent,
  type EventPayload,
  type Events,
  type HostedAttach,
  type HostedTaskRef,
  type HostedTaskState,
  type HostedUsageRecord,
  type InstanceKey,
  type Job,
  type JobQueue,
  type JobsRepo,
  type Leases,
  LIVE_HUB_NAME,
  type Licensing,
  type LiveAudience,
  type LiveEventsGateway,
  type Platform,
  type SecretSealer,
  type SiteSettingRow,
  type SiteSettings,
  type SiteSettingsRepo,
} from './ports'
export {
  createMemoryJobQueue,
  createMemoryJobsRepo,
  createMemoryLeases,
  createMemorySiteSettings,
  createMemorySiteSettingsRepo,
  plainSealer,
} from './testing'
export {
  type BackgroundTaskMode,
  type BackgroundTaskStep,
  backgroundTaskHandler,
  FREQUENT_CRON,
  runCronTasks,
} from './usecases/background-tasks'
export {
  assertProFeature,
  assertWithinLimit,
  type EditionCounts,
  type EditionDeps,
  getEditionSummary,
  getHostedDownloadUsage,
  isPro,
  ProRequiredError,
} from './usecases/editions'
export {
  createEvents,
  type DeliveryCooldown,
  defineEvent,
  type EventDelivery,
  type EventSubscriber,
  type EventSubscribers,
  type EventType,
  eventDeliveryHandler,
  on,
} from './usecases/events'
export {
  dispatchJob,
  enqueueJob,
  JOB_LEASE_MS,
  JOB_MAX_ATTEMPTS,
  JobDispatchError,
  type JobHandler,
  type JobHandlers,
  type JobMessage,
  type JobOutcome,
  latestJob,
  type NewJob,
  recoverJobs,
  runJob,
} from './usecases/jobs'
export {
  attachHostedDownload,
  getLicense,
  type LicenseDeps,
  licenseSynced,
  noteHostedFailure,
  noteHostedRefusal,
  readInstanceIdentity,
  startClaim,
  syncLicense,
} from './usecases/license'
export {
  announcing,
  membersListening,
  NO_LISTENER_PAUSE_MS,
  publishLive,
  resetLiveListeners,
  withLiveJobs,
} from './usecases/live-events'
export {
  adoptSiteOrigin,
  type ConfiguredRuntime,
  DEFAULT_PAUSE_LIMIT_MINUTES,
  DEFAULT_STREMIO_LIVE_STREAM_LIMIT,
  type InstanceSecrets,
  type InstanceSettingsChange,
  InvalidInstanceSettingError,
  type ResolvedRuntime,
  readSettings,
  resolveRuntime,
  SiteOriginFromEnvironmentError,
  type SiteOriginSource,
  updateInstanceSettings,
} from './usecases/runtime'
export { createSecretSealer } from './usecases/secret-sealer'
export { createSiteSettings } from './usecases/site-settings'
