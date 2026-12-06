import type { RouteEnv } from '@server/kernel/http'
import type { DownloaderRouting, EditionUsage, HostedDownloads, Platform } from '../ports'
import type { EditionDeps } from '../usecases/editions'
import type { LicenseDeps } from '../usecases/license'

/**
 * What the platform routes are given: the platform, and what the modules after it count against
 * Community's limits, run on the hosted downloader and route downloads through, which
 * `composition.ts` passes in.
 */
export type PlatformRouteDeps = Platform &
  LicenseDeps &
  EditionDeps & {
    editionUsage: EditionUsage
    hostedDownloads: HostedDownloads
    downloaderRouting: DownloaderRouting
  }

export type PlatformEnv = RouteEnv<PlatformRouteDeps>
