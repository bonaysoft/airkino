import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '../usecases/deps'

/** The views routes, given the views use cases' deps. */
export type ViewsEnv = RouteEnv<Deps, { user: AuthenticatedUser }>
