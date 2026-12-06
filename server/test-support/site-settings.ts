import { createMemorySiteSettings } from '@server/modules/platform'
import type { CloudRegistration, SiteSettingValues } from '@shared/settings'
import type { MetadataPreferences } from '@shared/types/metadata'

/** A registration whose last sync returned `license`. */
export function registrationWith(
  license: Partial<NonNullable<CloudRegistration['license']>> | null,
): CloudRegistration {
  return {
    instanceId: 'ins_test',
    license: license && { id: 'lic_test', edition: 'pro', status: 'active', entitlements: [], limits: {}, ...license },
    account: null,
    services: [],
    links: null,
    hostedRefusal: null,
    syncedAt: null,
  }
}

/** The site settings of an instance with an active Pro license, holding `initial` besides. */
export function proSiteSettings(initial: Partial<SiteSettingValues> = {}) {
  return createMemorySiteSettings({ cloud_registration: registrationWith({ entitlements: ['pro'] }), ...initial })
}

/** The instance's metadata preferences as stored, with `patch` over the defaults. */
export function metadataPreferences(patch: Partial<MetadataPreferences> = {}): MetadataPreferences {
  return {
    language: null,
    localizedArtwork: true,
    refreshInterval: 'weekly',
    lastRefreshedAt: null,
    refreshRequestedAt: null,
    ...patch,
  }
}
