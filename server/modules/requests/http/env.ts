import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '../usecases/deps'

/** The requests routes, given the requests use cases' deps. */
export type RequestsEnv = RouteEnv<Deps, { user: AuthenticatedUser }>
