import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { LibraryDeps } from '../usecases/deps'
import type { StorageScanDeps } from '../usecases/files'

export type StorageScanEnv = RouteEnv<StorageScanDeps, { user: AuthenticatedUser }>

/** The library's routes, given the library's deps. */
export type LibraryEnv = RouteEnv<LibraryDeps, { user: AuthenticatedUser }>
