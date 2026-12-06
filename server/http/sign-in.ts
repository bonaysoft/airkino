import { zValidator } from '@hono/zod-validator'
import { assertWithinLimit } from '@server/modules/platform'
import { editionUsage } from '@server/usecases/limit-usage'
import { listSignInBackdrops } from '@server/usecases/sign-in-backdrops'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'

const backdropsQuery = z.object({ language: z.string().trim().min(2).max(35).optional() }).strict()

/**
 * What the sign-in screen and adding a member need beyond the identity module's account routes;
 * registered before them, so the member limit is checked before the account is created.
 */
export function registerSignInRoutes(app: Hono<AppEnv>) {
  // Public: the sign-in screen asks before anyone has signed in. Only TMDB's public art, never library content.
  app.get('/auth/backdrops', zValidator('query', backdropsQuery), async (c) => {
    const items = await listSignInBackdrops(c.get('deps'), c.req.valid('query').language)
    c.header('Cache-Control', items.length ? 'public, max-age=3600' : 'no-store')
    return c.json({ items })
  })

  // Community counts members, administrator included (ADR 0010): adding one past the limit needs Pro.
  app.post('/auth/admin/create-user', async (c, next) => {
    await assertWithinLimit(c.get('deps'), 'members', editionUsage(c.get('deps')))
    await next()
  })
}
