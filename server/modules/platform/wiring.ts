// Builds the platform module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads drizzle and the schema, which `index.ts` must not, because every use
// case that reads a setting imports `index.ts`.
import type { createDb } from '@server/db/client'
import type { Platform } from './index'
import type { JobQueue, LiveEventsGateway } from './ports'
import { createJobsRepo } from './repos/jobs'
import { createLeasesRepo } from './repos/leases'
import { createSiteSettingsRepo } from './repos/site-settings'
import { withLiveJobs } from './usecases/live-events'
import { createSecretSealer } from './usecases/secret-sealer'
import { createSiteSettings } from './usecases/site-settings'

export { createJobsRepo } from './repos/jobs'
export { createLeasesRepo } from './repos/leases'
export { createSiteSettingsRepo } from './repos/site-settings'

/**
 * `credentialsSecret` is read when a secret is sealed or opened; `jobQueue` wakes the queue
 * consumer; `live` is the LiveHub that storage scans are announced on, when one is bound.
 */
export function createPlatform(
  db: ReturnType<typeof createDb>,
  credentialsSecret: () => string,
  jobQueue: JobQueue,
  live?: LiveEventsGateway,
): Platform {
  const siteSettingsRepo = createSiteSettingsRepo(db)
  const secretSealer = createSecretSealer(credentialsSecret)
  return {
    siteSettings: createSiteSettings(siteSettingsRepo, secretSealer),
    siteSettingsRepo,
    secretSealer,
    jobsRepo: withLiveJobs(createJobsRepo(db), live),
    jobQueue,
    leases: createLeasesRepo(db),
    liveEvents: live,
  }
}
export { CLOUD_ORIGIN, createCloud, signInstanceProof } from './gateways/cloud'
export { createLiveHubGateway } from './gateways/live-hub'
