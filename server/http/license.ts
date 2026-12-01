import { getLicense, syncLicense } from '@server/usecases/license'
import { CharterUnauthorizedError, CharterUnavailableError } from '@server/usecases/ports'
import type { Context, Hono } from 'hono'
import type { AppEnv } from './context'
import { requireAdminMiddleware } from './middleware'
import { problem } from './protocol'

/** This instance's license from Charter (ADR 0008), for administrators. */
export function registerLicenseRoutes(routes: Hono<AppEnv>) {
  routes.get('/license', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getLicense(c.get('deps')))
  })

  routes.post('/license/syncs', requireAdminMiddleware, async (c) => {
    try {
      const license = await syncLicense(c.get('deps'), credentialsSecret(c))
      c.header('Content-Location', `${new URL(c.req.url).origin}/api/license`)
      c.header('Cache-Control', 'private, no-store')
      return c.json(license)
    } catch (error) {
      if (error instanceof CharterUnavailableError || error instanceof CharterUnauthorizedError) {
        console.warn(JSON.stringify({ event: 'license.sync.failed', errorClass: error.name, message: error.message }))
        return problem(
          c,
          502,
          'license-sync-failed',
          'The license could not be synced',
          'Charter could not be reached or refused the request.',
        )
      }
      throw error
    }
  })
}

function credentialsSecret(c: Context<AppEnv>): string {
  const secret = c.env.CONNECTOR_CREDENTIALS_SECRET?.trim()
  if (!secret || secret.length < 32) throw new Error('CONNECTOR_CREDENTIALS_SECRET must be at least 32 characters.')
  return secret
}
