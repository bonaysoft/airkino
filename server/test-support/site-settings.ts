import { createMemorySiteSettings } from '@server/modules/platform'
import type { CloudRegistration, SiteSettingValues } from '@shared/settings'
import type { MetadataPreferences } from '@shared/types/metadata'

export function registrationWith(
  license: Partial<NonNullable<CloudRegistration['license']>> | null,
): CloudRegistration {
  return {
    instanceId: 'ins_test',
    rules: null,
    license: license && { id: 'lic_test', edition: 'pro', status: 'active', entitlements: [], limits: {}, ...license },
    account: null,
    services: [],
    links: null,
    hostedRefusal: null,
    syncedAt: null,
  }
}

export function proSiteSettings(initial: Partial<SiteSettingValues> = {}) {
  return createMemorySiteSettings({ cloud_registration: registrationWith({ entitlements: ['pro'] }), ...initial })
}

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
