// What the metadata use cases that read pages of public metadata are given (ADR 0024): the
// module's sources and providers, and the site's and the member's settings they are read under.
import type { Identity } from '@server/modules/identity'
import type { Platform } from '@server/modules/platform'
import type { Metadata } from '../ports'

export type Deps = Metadata & Pick<Platform, 'siteSettings'> & Pick<Identity, 'userSettings'>
