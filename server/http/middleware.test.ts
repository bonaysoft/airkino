import type { Env } from '@server/env'
import type { Deps } from '@server/usecases/deps'
import type { Accounts, AuthenticatedUser, IdentityRepo } from '@server/usecases/identity'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { AppEnv } from './context'
import { requireAuthMiddleware } from './middleware'

const env = {
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
  OIDC_ISSUER: 'https://issuer.airkino.test',
  BETTER_AUTH_SECRET: 'unit-test-better-auth-secret-0123456789abcdef',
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

describe('DPoP authentication middleware failures', () => {
  it.each([
    ['validator', () => failingDeps({ validator: new Error('validator unavailable') })],
    ['replay store', () => failingDeps({ replay: new Error('database unavailable') })],
    ['identity projection', () => failingDeps({ identity: new Error('database unavailable') })],
  ] as const)('preserves an unexpected %s failure as a server error', async (_name, createDeps) => {
    const response = await middlewareApp(createDeps()).request('/api/catalog/items', {
      headers: { authorization: 'DPoP token', dpop: 'proof' },
    })

    expect(response.status).toBe(500)
    expect(response.headers.has('www-authenticate')).toBe(false)
  })

  it('does not convert a downstream handler failure into an authentication error', async () => {
    const response = await middlewareApp(failingDeps()).request('/api/catalog/items', {
      headers: { authorization: 'DPoP token', dpop: 'proof' },
    })

    expect(response.status).toBe(500)
    expect(response.headers.has('www-authenticate')).toBe(false)
  })
})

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
    app.get('/api/catalog/items', (c) => c.json({ userId: c.get('principal').userId, kind: c.get('principal').kind }))
    return (path: string) => app.fetch(new Request(`https://airkino.test${path}`), env)
  }

  it('refuses a request without a session and advertises the DPoP challenge for Agent operations', async () => {
    const response = await sessionApp(sessionDeps(null))('/api/catalog/items')
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toMatch(/^DPoP algs="/)
  })

  it('refuses a member who has not yet replaced the initial password', async () => {
    const response = await sessionApp(sessionDeps({ user: { ...user, mustChangePassword: true } }))(
      '/api/catalog/items',
    )
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({ type: expect.stringContaining('password-change-required') })
  })

  it('lets a signed-in user through as a human principal', async () => {
    const response = await sessionApp(sessionDeps({ user }))('/api/catalog/items')
    expect(await response.json()).toEqual({ userId: 'user-1', kind: 'human' })
  })
})

function middlewareApp(deps: Deps) {
  const app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('deps', deps)
    await next()
  })
  app.use('*', requireAuthMiddleware)
  app.get('/api/catalog/items', () => {
    throw new Error('handler failed')
  })
  app.onError(() => new Response(null, { status: 500 }))
  return {
    request(path: string, init: RequestInit) {
      return app.fetch(new Request(`https://airkino.test${path}`, init), env)
    },
  }
}

function failingDeps(failures: { validator?: Error; replay?: Error; identity?: Error } = {}): Deps {
  const identityRepo = {
    async recordDpopProof() {
      if (failures.replay) throw failures.replay
      return true
    },
    async findUserByExternalIdentity() {
      if (failures.identity) throw failures.identity
      return user
    },
  } as unknown as IdentityRepo
  return {
    identityRepo,
    dpopTokenValidator: {
      async validate() {
        if (failures.validator) throw failures.validator
        return {
          issuer: 'https://issuer.airkino.test',
          subject: 'subject-1',
          scopes: ['media:read'],
          actor: { sub: 'agent-1' },
          proofJti: crypto.randomUUID(),
          keyThumbprint: 'thumbprint',
          replayExpiresAt: new Date(Date.now() + 300_000).toISOString(),
        }
      },
    },
  } as unknown as Deps
}
