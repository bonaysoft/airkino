import type { Identity } from '@server/modules/identity'
import type { Platform } from '@server/modules/platform'
import type { Metadata } from '../ports'

export type Deps = Metadata & Pick<Platform, 'siteSettings'> & Pick<Identity, 'userSettings'>
