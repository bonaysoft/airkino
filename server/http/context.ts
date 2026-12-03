import type { Env } from '@server/env'
import type { TraceContext } from '@server/observability/trace'
import type { Deps } from '@server/usecases/deps'
import type { AuthenticatedUser } from '@server/usecases/identity'

/** The signed-in member a request acts for. */
export type Principal = {
  userId: string
  role: 'admin' | 'user'
}

export type AppEnv = {
  Bindings: Env
  Variables: {
    user: AuthenticatedUser
    principal: Principal
    requestId: string
    trace: TraceContext
    deps: Deps
  }
}

/** Who titles are read for: the signed-in member, and the interface language they asked in. */
export function readerOf(c: { get(key: 'principal'): Principal }, language: string | undefined) {
  return { userId: c.get('principal').userId, language }
}
