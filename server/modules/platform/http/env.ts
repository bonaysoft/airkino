import type { RouteEnv } from '@server/kernel/http'
import type { EditionUsage, Platform } from '../ports'
import type { EditionDeps } from '../usecases/editions'
import type { LicenseDeps } from '../usecases/license'

/**
 * What the platform routes are given: the platform, and what the modules after it count against
 * Community's limits, which `composition.ts` passes in.
 */
export type PlatformRouteDeps = Platform &
  LicenseDeps &
  EditionDeps & {
    editionUsage: EditionUsage
  }

export type PlatformEnv = RouteEnv<PlatformRouteDeps>
