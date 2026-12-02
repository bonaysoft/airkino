import type { RawEnv } from '@server/env'
import { drizzle } from 'drizzle-orm/d1'
import * as schema from './schema'

export function createDb(env: Pick<RawEnv, 'DB'>) {
  return drizzle(env.DB, { schema })
}
