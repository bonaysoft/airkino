import { MEDIA_SOURCE_KINDS, METADATA_ADDON_IDS, SUBTITLE_SOURCE_IDS } from './types/metadata'

/**
 * What an outside source on Admin › Metadata is for: a primary catalogue (films, music, books),
 * an add-on to what those give, or a subtitle site.
 */
export const METADATA_SOURCE_ROLES = ['primary', 'addon', 'subtitles'] as const
export type MetadataSourceRole = (typeof METADATA_SOURCE_ROLES)[number]

/** The add-ons an administrator can set up; AirMeta itself has no settings to keep. */
export const STORED_METADATA_ADDON_IDS = METADATA_ADDON_IDS.filter((id) => id !== 'airmeta')

/** Every provider a stored source can be of, across the three roles. */
export const METADATA_SOURCE_PROVIDERS = [
  ...MEDIA_SOURCE_KINDS,
  ...STORED_METADATA_ADDON_IDS,
  ...SUBTITLE_SOURCE_IDS,
] as const
export type MetadataSourceProvider = (typeof METADATA_SOURCE_PROVIDERS)[number]

/** How a source's last check or call went; `quota` is a subtitle site out of downloads for now. */
export const METADATA_SOURCE_HEALTH_STATUSES = ['unknown', 'online', 'offline', 'quota'] as const
export type MetadataSourceHealthStatus = (typeof METADATA_SOURCE_HEALTH_STATUSES)[number]
