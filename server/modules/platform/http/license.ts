import { problem, requireAdminMiddleware } from '@server/kernel/http'
import type { Context, Hono } from 'hono'
import { CloudRefusedError, CloudUnauthorizedError, CloudUnavailableError } from '../ports'
import { getLicense, startClaim, syncLicense } from '../usecases/license'
import type { PlatformEnv } from './env'

export function registerLicenseRoutes(routes: Hono<PlatformEnv>) {
  routes.get('/license', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getLicense(c.get('deps')))
  })

  routes.post('/license/syncs', requireAdminMiddleware, async (c) => {
    try {
      const license = await syncLicense(c.get('deps'))
      c.header('Location', new URL('/api/license', c.req.url).toString())
      c.header('Cache-Control', 'private, no-store')
      return c.json(license, 201)
    } catch (error) {
      return cloudProblem(c, error)
    }
  })

  routes.post('/license/claims', requireAdminMiddleware, async (c) => {
    try {
      const claim = await startClaim(c.get('deps'))
      c.header('Location', new URL('/api/license', c.req.url).toString())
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
