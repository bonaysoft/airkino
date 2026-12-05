import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://metadata-busy.airkino.test'

afterEach(() => vi.unstubAllGlobals())

function request(path: string, cookie: string) {
  return app.fetch(new Request(`https://airkino.test${path}`, { headers: { cookie } }), {
    ...env,
    AIRMETA_ORIGIN: AIRMETA,
  })
}

async function signInMember(): Promise<string> {
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES ('busy-member', 'Member', 'member@airkino.test', 'user', 0, 'https://issuer.airkino.test', 'busy-member', ?, ?, ?)`,
    ).bind(new Date(now).toISOString(), now, now),
    sessionInsert(env.DB, 'busy-member', token),
  ])
  return await sessionCookie(token)
}

describe('a busy metadata service [spec: title/metadata-busy]', () => {
  it('tells the member metadata is busy, with when to try again, after asking AirMeta once', async () => {
    const cookie = await signInMember()
    const reads: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString())
        if (url.pathname === '/v1/providers') {
          return Response.json({ providers: [{ id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' }] })
        }
        if (url.origin === AIRMETA) reads.push(url.pathname)
        return Response.json(
          { type: 'about:blank', title: 'Too Many Requests', status: 429 },
          { status: 429, headers: { 'Retry-After': '45' } },
        )
      }),
    )

    const response = await request('/api/catalog/movies/603', cookie)

    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('45')
    expect(response.headers.get('Content-Type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'https://airkino.test/problems/metadata-busy',
      status: 503,
      detail: 'Metadata is busy right now; try again shortly.',
      retryAfter: 45,
    })
    expect(reads).toEqual(['/v1/tmdb/movie/603'])
    // Background work leaves AirMeta alone until then.
    const until = await env.DB.prepare(`SELECT value FROM instance_settings WHERE key = 'metadata_busy_until'`).first<{
      value: string
    }>()
    expect(Number(until?.value)).toBeGreaterThan(Date.now() + 40_000)
  })
})
