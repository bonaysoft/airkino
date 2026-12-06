import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '../usecases/deps'

/** The discovery routes, given the discovery use cases' deps. */
export type DiscoveryEnv = RouteEnv<Deps, { user: AuthenticatedUser }>
