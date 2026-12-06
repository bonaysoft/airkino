import { problem, requireAdminMiddleware } from '@server/kernel/http'
import type { Context, Hono } from 'hono'
import { CloudRefusedError, CloudUnauthorizedError, CloudUnavailableError } from '../ports'
import { getLicense, startClaim, syncLicense } from '../usecases/license'
import type { PlatformEnv } from './env'

/**
 * This instance's account, license and services from the cloud (ADR 0008, ADR 0011), for
 * administrators. The edition summary counts other modules' things, so views serves it.
 */
export function registerLicenseRoutes(routes: Hono<PlatformEnv>) {
  routes.get('/license', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getLicense(c.get('deps')))
  })

  routes.post('/license/syncs', requireAdminMiddleware, async (c) => {
    try {
      const license = await syncLicense(c.get('deps'))
      c.header('Content-Location', `${new URL(c.req.url).origin}/api/license`)
      c.header('Cache-Control', 'private, no-store')
      return c.json(license)
    } catch (error) {
      return cloudProblem(c, error)
    }
  })

  routes.post('/license/claims', requireAdminMiddleware, async (c) => {
    try {
      const claim = await startClaim(c.get('deps'))
      c.header('Cache-Control', 'private, no-store')
      return c.json(claim, 201)
    } catch (error) {
      if (error instanceof CloudRefusedError && error.reason === 'instance-claimed') {
        return problem(c, 409, 'instance-claimed', 'The instance is already connected', error.message)
      }
      return cloudProblem(c, error)
    }
  })
}

function cloudProblem(c: Context<PlatformEnv>, error: unknown) {
  if (error instanceof CloudUnavailableError || error instanceof CloudUnauthorizedError) {
    console.warn(JSON.stringify({ event: 'license.sync.failed', errorClass: error.name, message: error.message }))
    return problem(
      c,
      502,
      'license-sync-failed',
      'The license could not be synced',
      'The cloud could not be reached or refused the request.',
    )
  }
  throw error
}
