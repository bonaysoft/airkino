import type { RouteEnv } from '@server/kernel/http'
import type { AuthenticatedUser } from '@server/modules/identity'
import type { Deps } from '@server/usecases/deps'

export type { Principal } from '@server/kernel/http'

export type AppEnv = RouteEnv<Deps, { user: AuthenticatedUser }>

/** Who titles are read for: the signed-in member, and the interface language they asked in. */
export function readerOf(c: { get(key: 'principal'): { userId: string } }, language: string | undefined) {
  return { userId: c.get('principal').userId, language }
}
