import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '../usecases/deps'

/** The subscriptions routes, given the subscriptions use cases' deps. */
export type SubscriptionsEnv = RouteEnv<Deps, { user: AuthenticatedUser }>
