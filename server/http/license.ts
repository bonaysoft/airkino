import { getEditionSummary } from '@server/usecases/editions'
import { getLicense, startClaim, syncLicense } from '@server/usecases/license'
import { CharterRefusedError, CharterUnauthorizedError, CharterUnavailableError } from '@server/usecases/ports'
import type { Context, Hono } from 'hono'
import type { AppEnv } from './context'
import { requireAdminMiddleware } from './middleware'
import { problem } from './protocol'

/** This instance's account, license and services from Charter (ADR 0008, ADR 0011) and its edition (ADR 0010), for administrators. */
export function registerLicenseRoutes(routes: Hono<AppEnv>) {
  routes.get('/license', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getLicense(c.get('deps')))
  })

  routes.get('/edition', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getEditionSummary(c.get('deps')))
  })

  routes.post('/license/syncs', requireAdminMiddleware, async (c) => {
    try {
      const license = await syncLicense(c.get('deps'), credentialsSecret(c))
      c.header('Content-Location', `${new URL(c.req.url).origin}/api/license`)
      c.header('Cache-Control', 'private, no-store')
      return c.json(license)
    } catch (error) {
      return charterProblem(c, error)
    }
  })

  routes.post('/license/claims', requireAdminMiddleware, async (c) => {
    try {
      const claim = await startClaim(c.get('deps'), credentialsSecret(c))
      c.header('Cache-Control', 'private, no-store')
      return c.json(claim, 201)
    } catch (error) {
      if (error instanceof CharterRefusedError && error.reason === 'instance-claimed') {
        return problem(c, 409, 'instance-claimed', 'The instance is already connected', error.message)
      }
      return charterProblem(c, error)
    }
  })
}

function charterProblem(c: Context<AppEnv>, error: unknown) {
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

function credentialsSecret(c: Context<AppEnv>): string {
  const secret = c.env.connectorCredentialsSecret?.trim()
  if (!secret || secret.length < 32) throw new Error('The connector credentials secret must be at least 32 characters.')
  return secret
}
