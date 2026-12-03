import type { Env } from '@server/env'
import type { Deps } from '@server/usecases/deps'
import type { Accounts, AuthenticatedUser } from '@server/usecases/identity'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from './context'
import { requireAuthMiddleware } from './middleware'

const env = {
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
  authSecret: 'unit-test-better-auth-secret-0123456789abcdef',
} as unknown as Env

const user: AuthenticatedUser = {
  id: 'user-1',
  name: 'User',
  email: null,
  image: null,
  role: 'user',
  mustChangePassword: false,
  interfaceLanguage: null,
}

describe('session authentication middleware', () => {
  function sessionDeps(session: { user: AuthenticatedUser } | null): Deps {
    const accounts = {
      async getSession() {
        return session && { id: 'session-1', expiresAt: '2027-01-01T00:00:00.000Z', user: session.user }
      },
    } as unknown as Accounts
    return { accounts } as unknown as Deps
  }

  function sessionApp(deps: Deps) {
    const app = new Hono<AppEnv>()
    app.use('*', async (c, next) => {
      c.set('deps', deps)
      await next()
    })
    app.use('*', requireAuthMiddleware)
    app.get('/api/catalog/items', (c) => c.json(c.get('principal')))
    return (path: string, init?: RequestInit) => app.fetch(new Request(`https://airkino.test${path}`, init), env)
  }

  it('refuses a request without a session, and offers no token challenge', async () => {
    const response = await sessionApp(sessionDeps(null))('/api/catalog/items')
    expect(response.status).toBe(401)
    expect(response.headers.has('www-authenticate')).toBe(false)
  })

  it('refuses an access token in place of a session [spec: auth/agent-tokens-refused]', async () => {
    const response = await sessionApp(sessionDeps(null))('/api/catalog/items', {
      headers: { authorization: 'DPoP token', dpop: 'proof' },
    })
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({ type: expect.stringContaining('authentication-required') })
    expect(response.headers.has('www-authenticate')).toBe(false)
  })

  it('refuses a member who has not yet replaced the initial password', async () => {
    const response = await sessionApp(sessionDeps({ user: { ...user, mustChangePassword: true } }))(
      '/api/catalog/items',
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ type: expect.stringContaining('password-change-required') })
  })

  it('lets a signed-in member through as the principal', async () => {
    const response = await sessionApp(sessionDeps({ user }))('/api/catalog/items')
    expect(await response.json()).toEqual({ userId: 'user-1', role: 'user' })
  })
})
