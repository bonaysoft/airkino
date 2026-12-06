// The platform module: what every other module stands on. For now the site's settings and the
// sealing of secrets; jobs, leases and the queue follow (ADR 0024).
import type { SecretSealer, SiteSettings, SiteSettingsRepo } from './ports'

export type { SecretSealer, SiteSettingRow, SiteSettings, SiteSettingsRepo } from './ports'
export { createMemorySiteSettings, createMemorySiteSettingsRepo, plainSealer } from './testing'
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
}
