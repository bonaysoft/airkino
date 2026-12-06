import type { RouteEnv } from '@server/kernel/http'
import type { StorageDeps } from '../ports'

export type StorageEnv = RouteEnv<StorageDeps>
