import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '../usecases/deps'

export type AcquisitionEnv = RouteEnv<Deps, { user: AuthenticatedUser }>
