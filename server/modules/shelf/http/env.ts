import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { ShelfDeps } from '../usecases/deps'

/** The shelf's routes, given the shelf's deps. */
export type ShelfEnv = RouteEnv<ShelfDeps, { user: AuthenticatedUser }>
