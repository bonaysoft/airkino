import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => vi.unstubAllGlobals())

const cloudEnv = {
  AIRKINO_CLOUD_METADATA_URL: 'https://metadata.airkino.test',
  CONNECTOR_CREDENTIALS_SECRET: 'api-test-connector-credentials-secret-0123456789',
}

function request(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/merge-patch+json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    DOWNLOAD_RESOURCE_REF_SECRET: env.DOWNLOAD_RESOURCE_REF_SECRET || 'api-test-download-resource-ref-secret',
    ...cloudEnv,
  })
}

async function signIn(role: 'admin' | 'user'): Promise<string> {
  const id = `${role}-${crypto.randomUUID()}`
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(id, role, `${id}@airkino.test`, role, id, new Date().toISOString(), now, now),
    sessionInsert(env.DB, id, token),
  ])
  return await sessionCookie(token)
}

describe('Admin › Metadata', () => {
  it('keeps the extra sources and preferences, and only administrators reach them', async () => {
    const member = await signIn('user')
    expect((await request('/api/metadata/addons', { cookie: member })).status).toBe(403)

    const cookie = await signIn('admin')
    const listed = await request('/api/metadata/addons', { cookie })
    expect(await listed.json()).toEqual({
      items: [
        { id: 'omdb', enabled: false, requiresKey: true, keyHint: null, updatedAt: null },
        { id: 'fanart', enabled: false, requiresKey: true, keyHint: null, updatedAt: null },
        { id: 'bangumi', enabled: false, requiresKey: false, keyHint: null, updatedAt: null },
      ],
    })

    const refused = await request('/api/metadata/addons/omdb', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: true }),
    })
    expect(refused.status).toBe(409)

    const saved = await request('/api/metadata/addons/omdb', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: true, apiKey: 'omdb-key-1234' }),
    })
    expect(await saved.json()).toMatchObject({ id: 'omdb', enabled: true, keyHint: '1234' })
    const wrongType = await request('/api/metadata/addons/omdb', {
      method: 'PATCH',
      cookie,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: false }),
    })
    expect(wrongType.status).toBe(415)

    expect(await (await request('/api/metadata/preferences', { cookie })).json()).toEqual({
      language: null,
      localizedArtwork: true,
      refreshInterval: 'weekly',
      lastRefreshedAt: null,
      refreshRequestedAt: null,
    })
    const preferences = await request('/api/metadata/preferences', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ language: 'en-US', refreshInterval: 'monthly' }),
    })
    expect(await preferences.json()).toMatchObject({ language: 'en-US', refreshInterval: 'monthly' })
    expect(
      (
        await request('/api/metadata/preferences', {
          method: 'PATCH',
          cookie,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ language: 'en-US' }),
        })
      ).status,
    ).toBe(415)

    const refreshed = await request('/api/metadata/refreshes', { method: 'POST', cookie })
    expect(refreshed.status).toBe(202)
    // Nothing in the library is stale, so the pass completes at once.
    expect(await refreshed.json()).toMatchObject({
      refreshRequestedAt: expect.any(String),
      lastRefreshedAt: expect.any(String),
    })
  })

  it('reads samples through the current settings and shows titles in the display language [spec: admin/metadata-display-language]', async () => {
    const cookie = await signIn('admin')
    const languages: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : input.toString())
        if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'tmdb' }] })
        if (url.pathname.startsWith('/v1/tmdb/genre/')) return Response.json({ genres: [] })
        if (url.pathname === '/v1/tmdb/movie/693134') {
          const language = url.searchParams.get('language') ?? ''
          languages.push(language)
          return Response.json({
            id: 693134,
            title: language === 'zh-CN' ? '沙丘2' : 'Dune: Part Two',
            original_title: 'Dune: Part Two',
            overview: language === 'zh-CN' ? '中文简介' : 'English overview',
            release_date: '2024-02-27',
            poster_path: '/p.jpg',
          })
        }
        if (url.hostname === 'www.omdbapi.com') return Response.json({ Response: 'False', Error: 'Invalid API key!' })
        return new Response('unexpected', { status: 404 })
      }),
    )

    const sample = await request('/api/metadata/samples/tmdb', { cookie })
    expect(await sample.json()).toMatchObject({ ok: true, title: 'Dune: Part Two', mode: 'managed' })

    await request('/api/metadata/addons/omdb', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ apiKey: 'bad-key' }),
    })
    expect(await (await request('/api/metadata/samples/omdb', { cookie })).json()).toMatchObject({
      ok: false,
      message: 'OMDb: Invalid API key!',
    })

    // A Chinese reader sees Chinese until the admin sets English for everyone.
    const before = await request('/api/catalog/movies/693134?language=zh-CN', { cookie })
    expect(await before.json()).toMatchObject({ title: '沙丘2', overview: '中文简介' })
    await request('/api/metadata/preferences', { method: 'PATCH', cookie, body: JSON.stringify({ language: 'en-US' }) })
    const after = await request('/api/catalog/movies/693134?language=zh-CN', { cookie })
    expect(await after.json()).toMatchObject({ title: 'Dune: Part Two', overview: 'English overview' })
    expect(languages).toContain('zh-CN')
    expect(languages.at(-1)).toBe('en-US')
  })

  it('adds OMDb scores and a fanart.tv logo to a title once they are turned on [spec: admin/metadata-addons]', async () => {
    const cookie = await signIn('admin')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(input instanceof Request ? input.url : input.toString())
        if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'tmdb' }] })
        if (url.pathname.startsWith('/v1/tmdb/genre/')) return Response.json({ genres: [] })
        if (url.pathname === '/v1/tmdb/movie/693134') {
          return Response.json({
            id: 693134,
            title: 'Dune: Part Two',
            original_title: 'Dune: Part Two',
            release_date: '2024-02-27',
            external_ids: { imdb_id: 'tt15239678' },
            images: { logos: [] },
          })
        }
        if (url.hostname === 'www.omdbapi.com') {
          return Response.json({
            Response: 'True',
            Title: 'Dune: Part Two',
            Ratings: [
              { Source: 'Internet Movie Database', Value: '8.5/10' },
              { Source: 'Rotten Tomatoes', Value: '92%' },
              { Source: 'Metacritic', Value: '79/100' },
            ],
          })
        }
        if (url.hostname === 'webservice.fanart.tv') {
          return Response.json({ hdmovielogo: [{ url: 'https://assets.fanart.tv/dune.png', lang: 'en', likes: '4' }] })
        }
        return new Response('unexpected', { status: 404 })
      }),
    )

    const plain = await (await request('/api/catalog/movies/693134', { cookie })).json()
    expect(plain).toMatchObject({ logoUrl: null })
    expect(plain).not.toHaveProperty('externalRatings')

    for (const [id, apiKey] of [
      ['omdb', 'omdb-key'],
      ['fanart', 'fanart-key'],
    ]) {
      const saved = await request(`/api/metadata/addons/${id}`, {
        method: 'PATCH',
        cookie,
        body: JSON.stringify({ enabled: true, apiKey }),
      })
      expect(saved.status).toBe(200)
    }
    const enriched = await (await request('/api/catalog/movies/693134', { cookie })).json()
    expect(enriched).toMatchObject({
      logoUrl: 'https://assets.fanart.tv/dune.png',
      externalRatings: [
        { source: 'imdb', value: '8.5/10' },
        { source: 'rottenTomatoes', value: '92%' },
        { source: 'metacritic', value: '79/100' },
      ],
    })
  })
})
