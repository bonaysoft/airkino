import type { RouteEnv } from '@server/kernel/http'
import type { EditionUsage, HostedDownloads, Platform } from '../ports'
import type { EditionDeps } from '../usecases/editions'
import type { LicenseDeps } from '../usecases/license'

/**
 * What the platform routes are given: the platform, and what the modules after it count against
 * Community's limits and run on the hosted downloader, which `composition.ts` passes in.
 */
export type PlatformRouteDeps = Platform &
  LicenseDeps &
  EditionDeps & {
    editionUsage: EditionUsage
    hostedDownloads: HostedDownloads
  }

export type PlatformEnv = RouteEnv<PlatformRouteDeps>
