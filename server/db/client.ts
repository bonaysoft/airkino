import type { RawEnv } from '@server/env'
import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

export function createDb(env: Pick<RawEnv, 'DB'>) {
  return drizzle(env.DB, { schema })
}

export const D1_MAX_BOUND_PARAMETERS = 100

export function rowsPerStatement(parametersPerRow: number, otherParameters = 0) {
  return Math.floor((D1_MAX_BOUND_PARAMETERS - otherParameters) / parametersPerRow)
}
