import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { StorageScanDeps } from '../usecases/files'

export type StorageScanEnv = RouteEnv<StorageScanDeps, { user: AuthenticatedUser }>
