import { adoptSiteOrigin } from '@server/usecases/instance-settings'
import type { Context, MiddlewareHandler } from 'hono'
import type { AppEnv } from './context'
import { problem } from './protocol'

export const requireAuthMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const session = await c.get('deps').accounts.getSession(c.req.raw.headers)
  if (!session) return problem(c, 401, 'authentication-required', 'Authentication required')
  if (session.user.mustChangePassword) {
    return problem(c, 403, 'password-change-required', 'Choose your own password before using Airkino')
  }
  c.set('principal', { userId: session.user.id, role: session.user.role })
  c.set('user', session.user)
  if (session.user.role === 'admin') await adoptRequestOrigin(c)
  await next()
}

/**
 * With no site origin saved, the first signed-in administrator's origin becomes the site origin.
 * An anonymous request never saves one, so a stray hostname cannot claim the instance.
 */
async function adoptRequestOrigin(c: Context<AppEnv>) {
  if (c.env.siteOriginSource !== 'request' || !c.env.PUBLIC_APP_ORIGIN) return
  c.env.PUBLIC_APP_ORIGIN = await adoptSiteOrigin(c.get('deps'), c.env.PUBLIC_APP_ORIGIN, Date.now())
  c.env.siteOriginSource = 'setting'
}

/** Administrators are signed-in members with the admin role. */
export function isAdministrator(c: Context<AppEnv>): boolean {
  return c.get('principal').role === 'admin'
}

export const requireAdminMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!isAdministrator(c)) {
    return problem(c, 403, 'administrator-required', 'Administrator access required')
  }
  await next()
}
