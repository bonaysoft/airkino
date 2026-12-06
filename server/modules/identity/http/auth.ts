import { zValidator } from '@hono/zod-validator'
import { readConfig } from '@server/config'
import { problem } from '@server/kernel/http'
import { assertWithinLimit } from '@server/modules/platform'
import { Hono } from 'hono'
import { z } from 'zod'
import { MIN_PASSWORD_LENGTH } from '../domain/credentials'
import { getInterfaceLanguage } from '../usecases/account'
import { chooseOwnPassword, SamePasswordError, setUpFirstAdministrator } from '../usecases/accounts'
import { countedMembers } from '../usecases/members'
import type { IdentityEnv } from './env'

const password = z.string().min(MIN_PASSWORD_LENGTH).max(128)
const setupSchema = z
  .object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), password })
  .strict()
const choosePasswordSchema = z.object({ password }).strict()

/** Account routes under /auth: Airkino's own (session, setup, first password) and Better Auth's. */
export const authRoutes = new Hono<IdentityEnv>()

// Community counts members, administrator included (ADR 0010): adding one past the limit needs Pro.
// Registered ahead of Better Auth's routes, so the limit is checked before the account is created.
authRoutes.post('/auth/admin/create-user', async (c, next) => {
  const deps = c.get('deps')
  await assertWithinLimit(deps, 'members', async () => (await countedMembers(deps)).length)
  await next()
})

authRoutes.get('/auth/session', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  const deps = c.get('deps')
  const session = await deps.accounts.getSession(c.req.raw.headers)
  const user = session && {
    ...session.user,
    interfaceLanguage: (await getInterfaceLanguage(deps, session.user.id)).language,
  }
  return c.json({
    user,
    ...(session ? { expiresAt: session.expiresAt } : { setupRequired: await deps.accounts.setupRequired() }),
    passwordReset: deps.accounts.passwordResetByEmail ? 'email' : 'administrator',
  })
})

authRoutes.post('/auth/setup', zValidator('json', setupSchema), async (c) => {
  if (c.req.header('Origin') !== readConfig(c.env).appOrigin) return c.body(null, 403)
  const cookies = await setUpFirstAdministrator(c.get('deps').accounts, c.req.valid('json'), c.req.raw.headers)
  if (!cookies) return problem(c, 409, 'already-set-up', 'This instance already has an administrator')
  for (const cookie of cookies.getSetCookie()) c.header('Set-Cookie', cookie, { append: true })
  return c.json({ ok: true }, 201)
})

authRoutes.post('/auth/password/choose', zValidator('json', choosePasswordSchema), async (c) => {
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

authRoutes.on(['GET', 'POST'], '/auth/*', (c) => c.get('deps').accounts.handle(c.req.raw))
