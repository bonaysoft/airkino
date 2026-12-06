// The platform module: what every other module stands on. The site's settings, the sealing of
// secrets, jobs with the queue that wakes them, leases, and the edition with the license synced
// from the cloud (ADR 0024). What the edition counts and the hosted downloader a sync provisions
// belong to later modules, so their callers pass them in.
import type { JobQueue, JobsRepo, Leases, SecretSealer, SiteSettings, SiteSettingsRepo } from './ports'

export {
  type Cloud,
  type CloudClaim,
  type CloudRefusal,
  CloudRefusedError,
  type CloudSync,
  CloudUnauthorizedError,
  CloudUnavailableError,
  type EditionUsage,
  type HostedAttach,
  type HostedDownloads,
  type HostedTaskRef,
  type HostedTaskState,
  type HostedUsageReader,
  type HostedUsageRecord,
  type InstanceKey,
  type Job,
  type JobQueue,
  type JobsRepo,
  type Leases,
  type Licensing,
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
  assertProFeature,
  assertWithinLimit,
  type EditionDeps,
  getEditionSummary,
  getHostedDownloadUsage,
  isPro,
  ProRequiredError,
} from './usecases/editions'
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
export { getLicense, type LicenseDeps, readInstanceIdentity, startClaim, syncLicense } from './usecases/license'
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

/** What the platform module gives the rest of the server. */
export interface Platform {
  siteSettings: SiteSettings
  siteSettingsRepo: SiteSettingsRepo
  secretSealer: SecretSealer
  jobsRepo: JobsRepo
  jobQueue: JobQueue
  leases: Leases
}
