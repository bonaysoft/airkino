import type { openapiDocument } from '@server/openapi/openapi'
import { describe, expect, it } from 'vitest'
import { app } from './app'
import type { Env } from './env'

// The DB throws on any access: these tests cover routing, auth gating, and
// validation, all of which must resolve before any persistence is touched.
const env = {
  ASSETS: { fetch: async () => new Response(null, { status: 404 }) },
  DB: new Proxy(
    {},
    {
      get() {
        throw new Error('Unexpected database access in http wiring test.')
      },
    },
  ),
  PUBLIC_APP_ORIGIN: 'https://airkino.test',
  authSecret: 'unit-test-better-auth-secret-0123456789abcdef',
  settings: { mailFrom: null, trakt: null, musicAutoTagging: false, stremioLiveStreamLimit: 2 },
} as unknown as Env

function request(path: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), env)
}

describe('http wiring', () => {
  it.each([
    '/api',
    '/api/health',
    '/api/openapi.json',
    '/api/docs',
  ])('serves %s without credentials or application dependencies', async (path) => {
    const publicEnv = {
      PUBLIC_APP_ORIGIN: 'https://airkino.test',
      get DB() {
        throw new Error('Public service metadata must not initialize the database.')
      },
    } as unknown as Env
    const response = await app.fetch(new Request(`https://airkino.test${path}`), publicEnv)

    expect(response.status).toBe(200)
    expect(response.headers.get('link')).toContain('<https://airkino.test/api/openapi.json>; rel="service-desc"')
    expect(response.headers.has('www-authenticate')).toBe(false)
    expect(response.headers.has('location')).toBe(false)
    if (path === '/api/docs') {
      expect(response.headers.get('content-type')).toContain('text/html')
      const html = await response.text()
      expect(html).toContain('<title>Airkino API</title>')
      expect(html).toContain('/api/openapi.json')
      expect(html).toContain('createApiReference')
    } else {
      expect(response.headers.get('content-type')).toContain('application/json')
    }
    if (path === '/api/openapi.json') {
      const document = (await response.json()) as ReturnType<typeof openapiDocument>
      expect(document.info.version).toBe('2.0.0')
      expect(document.paths).toHaveProperty(['/openapi.json', 'get', 'security'], [])
      expect(document.paths['/downloads'].post.security).toEqual([{ accountSession: [] }])
    }
  })

  it('no longer serves protected resource metadata for Agent tokens [spec: auth/agent-tokens-refused]', async () => {
    const response = await request('/.well-known/oauth-protected-resource/api')
    expect(response.status).toBe(404)
  })

  it('answers the sign-in backdrops without a session, and with none when the catalog is unreachable [spec: auth/sign-in-backdrop]', async () => {
    const response = await request('/auth/backdrops?language=en-US')
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ items: [] })
    expect((await request('/auth/backdrops?page=2')).status).toBe(422)
  })

  it('serves the health check without authentication', async () => {
    const response = await request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, name: 'airkino' })
  })

  it('uses authentication rather than a protocol version header for protected routes', async () => {
    const response = await app.fetch(new Request('https://airkino.test/api/library'), env)
    expect(response.status).toBe(401)
    expect(await response.json()).toMatchObject({
      type: 'https://airkino.test/problems/authentication-required',
      status: 401,
    })
  })

  it('keeps keyed music downloads outside the session auth wall', async () => {
    const response = await request('/api/music/tracks/track-1/content')
    expect(response.status).toBe(422)
    expect(response.headers.get('content-type')).toContain('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'https://airkino.test/problems/validation-error',
      status: 422,
      errors: expect.any(Array),
    })
  })

  it('rejects unauthenticated requests to protected routes', async () => {
    for (const path of ['/api/library/items', '/api/downloads', '/api/catalog/items?q=dune']) {
      const response = await request(path)
      expect(response.status, path).toBe(401)
    }

    for (const path of ['/api/catalog/items?q=dune', '/api/connectors']) {
      expect((await request(path)).headers.has('www-authenticate'), path).toBe(false)
    }
  })

  it('rejects unauthenticated admin routes at the auth wall, not the admin wall', async () => {
    const response = await request('/api/media-sources')
    expect(response.status).toBe(401)
  })
})
