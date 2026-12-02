import { zValidator } from '@hono/zod-validator'
import { readConfig } from '@server/config'
import { assertWithinLimit } from '@server/usecases/editions'
import {
  chooseOwnPassword,
  MIN_PASSWORD_LENGTH,
  SamePasswordError,
  setUpFirstAdministrator,
} from '@server/usecases/identity'
import { listSignInBackdrops } from '@server/usecases/sign-in-backdrops'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem } from './protocol'

const password = z.string().min(MIN_PASSWORD_LENGTH).max(128)
const setupSchema = z
  .object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), password })
  .strict()
const choosePasswordSchema = z.object({ password }).strict()
const backdropsQuery = z.object({ language: z.string().trim().min(2).max(35).optional() }).strict()

/** Account routes under /auth: Airkino's own (session, setup, first password) and Better Auth's. */
export function registerIdentityRoutes(app: Hono<AppEnv>) {
  app.get('/auth/session', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const accounts = c.get('deps').accounts
    const session = await accounts.getSession(c.req.raw.headers)
    return c.json({
      user: session?.user ?? null,
      ...(session ? { expiresAt: session.expiresAt } : { setupRequired: await accounts.setupRequired() }),
      passwordReset: accounts.passwordResetByEmail ? 'email' : 'administrator',
    })
  })

  app.post('/auth/setup', zValidator('json', setupSchema), async (c) => {
    if (c.req.header('Origin') !== readConfig(c.env).appOrigin) return c.body(null, 403)
    const cookies = await setUpFirstAdministrator(c.get('deps').accounts, c.req.valid('json'), c.req.raw.headers)
    if (!cookies) return problem(c, 409, 'already-set-up', 'This instance already has an administrator')
    for (const cookie of cookies.getSetCookie()) c.header('Set-Cookie', cookie, { append: true })
    return c.json({ ok: true }, 201)
  })

  app.post('/auth/password/choose', zValidator('json', choosePasswordSchema), async (c) => {
    if (c.req.header('Origin') !== readConfig(c.env).appOrigin) return c.body(null, 403)
    const accounts = c.get('deps').accounts
    const session = await accounts.getSession(c.req.raw.headers)
    if (!session) return problem(c, 401, 'authentication-required', 'Authentication required')
    if (!session.user.mustChangePassword) {
      return problem(c, 409, 'password-already-chosen', 'Change the password from the account settings')
    }
    try {
      await chooseOwnPassword(accounts, session.user.id, c.req.valid('json').password)
    } catch (error) {
      if (error instanceof SamePasswordError) {
        return problem(c, 422, 'same-password', 'The new password must differ from the initial one')
      }
      throw error
    }
    return c.body(null, 204)
  })

  // Public: the sign-in screen asks before anyone has signed in. Only TMDB's public art, never library content.
  app.get('/auth/backdrops', zValidator('query', backdropsQuery), async (c) => {
    const items = await listSignInBackdrops(c.get('deps'), c.req.valid('query').language)
    c.header('Cache-Control', items.length ? 'public, max-age=3600' : 'no-store')
    return c.json({ items })
  })

  // Community counts members, administrator included (ADR 0010): adding one past the limit needs Pro.
  app.post('/auth/admin/create-user', async (c) => {
    await assertWithinLimit(c.get('deps'), 'members')
    return c.get('deps').accounts.handle(c.req.raw)
  })

  app.on(['GET', 'POST'], '/auth/*', (c) => c.get('deps').accounts.handle(c.req.raw))
}
