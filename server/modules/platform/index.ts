// The platform module: what every other module stands on. The site's settings, the sealing of
// secrets, jobs with the queue that wakes them, and leases (ADR 0024).
import type { JobQueue, JobsRepo, Leases, SecretSealer, SiteSettings, SiteSettingsRepo } from './ports'

export type {
  Job,
  JobQueue,
  JobsRepo,
  Leases,
  SecretSealer,
  SiteSettingRow,
  SiteSettings,
  SiteSettingsRepo,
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
