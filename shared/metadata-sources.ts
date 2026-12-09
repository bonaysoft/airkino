import { MEDIA_SOURCE_KINDS, METADATA_ADDON_IDS, SUBTITLE_SOURCE_IDS } from './types/metadata'

export const METADATA_SOURCE_ROLES = ['primary', 'addon', 'subtitles'] as const
export type MetadataSourceRole = (typeof METADATA_SOURCE_ROLES)[number]

export const STORED_METADATA_ADDON_IDS = METADATA_ADDON_IDS.filter((id) => id !== 'airmeta')

export const METADATA_SOURCE_PROVIDERS = [
  ...MEDIA_SOURCE_KINDS,
  'musicbrainz',
  'openlibrary',
  ...STORED_METADATA_ADDON_IDS,
  ...SUBTITLE_SOURCE_IDS,
] as const
export type MetadataSourceProvider = (typeof METADATA_SOURCE_PROVIDERS)[number]

export const METADATA_SOURCE_HEALTH_STATUSES = ['unknown', 'online', 'offline', 'quota'] as const
export type MetadataSourceHealthStatus = (typeof METADATA_SOURCE_HEALTH_STATUSES)[number]
