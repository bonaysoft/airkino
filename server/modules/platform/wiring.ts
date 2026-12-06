// Builds the platform module over D1. Only `server/composition.ts` and the API tests import
// this file: it loads drizzle and the schema, which `index.ts` must not, because every use
// case that reads a setting imports `index.ts`.
import type { createDb } from '@server/db/client'
import type { Platform } from './index'
import { createSiteSettingsRepo } from './repos/site-settings'
import { createSecretSealer } from './usecases/secret-sealer'
import { createSiteSettings } from './usecases/site-settings'

export { createSiteSettingsRepo } from './repos/site-settings'

/** `credentialsSecret` is read when a secret is sealed or opened. */
export function createPlatform(db: ReturnType<typeof createDb>, credentialsSecret: () => string): Platform {
  const siteSettingsRepo = createSiteSettingsRepo(db)
  const secretSealer = createSecretSealer(credentialsSecret)
  return { siteSettings: createSiteSettings(siteSettingsRepo, secretSealer), siteSettingsRepo, secretSealer }
}
