import type { RouteEnv } from '@server/kernel/http'
import type { UserSettings } from '@server/modules/identity'
import type { SiteSettings } from '@server/modules/platform'
import type { Metadata } from '../ports'

/** What the metadata routes need of the server. */
export type MetadataRouteDeps = Metadata & { siteSettings: SiteSettings; userSettings: UserSettings }

export type MetadataEnv = RouteEnv<MetadataRouteDeps>
