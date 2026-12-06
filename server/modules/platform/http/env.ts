import type { RouteEnv } from '@server/kernel/http'
import type { Platform } from '../ports'
import type { EditionDeps } from '../usecases/editions'
import type { LicenseDeps } from '../usecases/license'

/** What the platform routes are given: the platform, the license and the edition. */
export type PlatformRouteDeps = Platform & LicenseDeps & EditionDeps

export type PlatformEnv = RouteEnv<PlatformRouteDeps>
