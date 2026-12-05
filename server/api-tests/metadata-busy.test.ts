import { env } from 'cloudflare:test'
import { createInstanceSettingsRepo } from '@server/adapters/repos/instance-settings'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { createDb } from '@server/db/client'
import { holdMetadataCooldown, metadataCooldownUntil } from '@server/usecases/metadata-cooldown'
import { refreshMusicChartSnapshots } from '@server/usecases/music-charts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://metadata-busy.airkino.test'

afterEach(() => vi.unstubAllGlobals())

function request(path: string, cookie: string, init?: RequestInit) {
  const headers = new Headers(init?.headers)
  headers.set('Cookie', cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    AIRMETA_ORIGIN: AIRMETA,
    AIRMETA_LISTING_CACHE: 'off',
  })
}

async function signInMember(role: 'admin' | 'user' = 'user'): Promise<string> {
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES ('busy-member', 'Member', 'member@airkino.test', ?, 0, 'https://issuer.airkino.test', 'busy-member', ?, ?, ?)`,
    ).bind(role, new Date(now).toISOString(), now, now),
    sessionInsert(env.DB, 'busy-member', token),
  ])
  return await sessionCookie(token)
}

describe('a busy metadata service [spec: title/metadata-busy]', () => {
  it('leaves a direct Open Library rate limit with that provider', async () => {
    const cookie = await signInMember()
    const fetch = vi.fn(async (input: string | URL) => {
      const url = new URL(input.toString())
      if (url.origin === AIRMETA) return Response.json({ providers: [] })
      expect(url.origin).toBe('https://openlibrary.org')
      return new Response(null, { status: 429 })
    })
    vi.stubGlobal('fetch', fetch)

    const response = await request('/api/catalog/books/openlibrary%3Awork%3AOL45804W', cookie)
    expect(response.status).toBe(502)
    expect(await response.json()).toMatchObject({ type: 'https://airkino.test/problems/upstream-unavailable' })
    expect(await env.DB.prepare("SELECT 1 FROM instance_settings WHERE key = 'metadata_busy_until'").first()).toBeNull()
  })

  it('reports a personal OMDb quota error without starting an AirMeta cooldown', async () => {
    await seedProLicense()
    const cookie = await signInMember('admin')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString())
        if (url.origin === AIRMETA) return Response.json({ providers: [] })
        expect(url.origin).toBe('https://www.omdbapi.com')
        expect(url.searchParams.get('apikey')).toBe('personal-key')
        return new Response(null, { status: 429 })
      }),
    )
    const edited = await request('/api/metadata/addons/omdb', cookie, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: true, apiKey: 'personal-key' }),
    })
    expect(edited.status).toBe(200)
    const response = await request('/api/metadata/samples/omdb', cookie)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: false, provider: 'omdb', message: 'OMDb request failed: 429' })
    expect(await env.DB.prepare("SELECT 1 FROM instance_settings WHERE key = 'metadata_busy_until'").first()).toBeNull()
  })

  it('never shortens the cooldown in D1 [spec: admin/background-yields-when-busy]', async () => {
    const deps = { instanceSettingsRepo: createInstanceSettingsRepo(createDb(env)) }
    const now = 1_000_000
    await Promise.all([holdMetadataCooldown(deps, 120, now), holdMetadataCooldown(deps, 30, now)])
    await holdMetadataCooldown(deps, 10, now + 60_000)
    expect(await metadataCooldownUntil(deps, now)).toBe(now + 120_000)
    await holdMetadataCooldown(deps, 120, now + 60_000)
    expect(await metadataCooldownUntil(deps, now)).toBe(now + 180_000)
  })

  it.each([
    { path: 'songs-country/entries?country=us', provider: 'applemusic', nested: false, retryAfter: '35' },
    { path: 'songs-top/entries', provider: 'deezer', nested: true, retryAfter: '60' },
    { path: 'songs-spotify/entries?country=us', provider: 'kworb', nested: false, retryAfter: '35' },
  ])('returns a pending chart when AirMeta refuses a $provider chart read', async ({
    path,
    provider,
    nested,
    retryAfter,
  }) => {
    const cookie = await signInMember()
    const fetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input.toString())
      if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: provider }] })
      expect(url.pathname).toBe('/v1/batch')
      expect(init?.body).toContain(`/v1/${provider}/`)
      return nested
        ? Response.json({ responses: [{ status: 429, body: null }] })
        : new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } })
    })
    vi.stubGlobal('fetch', fetch)

    const response = await request(`/api/charts/${path}`, cookie)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ items: [], pending: true })
    expect(fetch).not.toHaveBeenCalled()
    const deps = createDeps({ ...env, AIRMETA_ORIGIN: AIRMETA, AIRMETA_LISTING_CACHE: 'off' })
    expect(await refreshMusicChartSnapshots(deps)).toMatchObject({ failed: 1, coolingDown: true })
    expect((await request(`/api/charts/${path}`, cookie)).status).toBe(502)
  })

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
          { status: 429, headers: { 'Retry-After': '999999' } },
        )
      }),
    )

    const response = await request('/api/catalog/movies/603', cookie)

    expect(response.status).toBe(503)
    expect(response.headers.get('Retry-After')).toBe('900')
    expect(response.headers.get('Content-Type')).toBe('application/problem+json')
    expect(await response.json()).toMatchObject({
      type: 'https://airkino.test/problems/metadata-busy',
      status: 503,
      detail: 'Metadata is busy right now; try again shortly.',
      retryAfter: 900,
    })
    expect(reads).toEqual(['/v1/tmdb/movie/603'])
    // Background work leaves AirMeta alone until then.
    const until = await env.DB.prepare(`SELECT value FROM instance_settings WHERE key = 'metadata_busy_until'`).first<{
      value: string
    }>()
    expect(Number(until?.value)).toBeGreaterThan(Date.now() + 890_000)
    expect(Number(until?.value)).toBeLessThanOrEqual(Date.now() + 900_000)
  })
})
