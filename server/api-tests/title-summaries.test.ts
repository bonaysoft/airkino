import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://title-summaries.airkino.test'

afterEach(() => vi.unstubAllGlobals())

async function member(savedCount = 0) {
  const now = new Date().toISOString()
  const token = crypto.randomUUID()
  const userId = 'summary-member'
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(
      userId,
      'Summary Member',
      'summary-member@airkino.test',
      Date.now(),
      Date.now(),
    ),
    sessionInsert(env.DB, userId, token),
    ...Array.from({ length: savedCount }, (_, index) =>
      env.DB.prepare(`INSERT INTO library
        (id, user_id, media_key, kind, tmdb_id, saved_at, created_at, updated_at)
        VALUES (?, ?, ?, 'movie', ?, ?, ?, ?)`).bind(
        `saved-${String(index).padStart(3, '0')}`,
        userId,
        `tmdb:movie:${index + 1}`,
        index + 1,
        now,
        now,
        now,
      ),
    ),
  ])
  return { userId, now, cookie: await sessionCookie(token) }
}

function mockAirMeta(statusFor = (_id: number) => 200) {
  const requests: Array<{ path: string; size: number }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input.toString())
      if (url.pathname === '/v1/providers') return Response.json({ providers: [{ id: 'tmdb' }] })
      const body = init?.body ? (JSON.parse(String(init.body)) as { requests: Array<{ path: string }> }) : undefined
      requests.push({ path: url.pathname, size: body?.requests.length ?? 0 })
      if (url.pathname !== '/v1/batch' || !body || init?.method !== 'POST') return new Response(null, { status: 500 })
      return Response.json({
        responses: body.requests.map(({ path }) => {
          const id = Number(new URL(path, AIRMETA).pathname.split('/').pop())
          const status = statusFor(id)
          if (status !== 200) return { status, body: {} }
          return {
            status,
            body: {
              id,
              title: `Film ${id}`,
              poster_path: `/${id}.jpg`,
              genres: [{ id: 18, name: 'Drama' }],
            },
          }
        }),
      })
    }),
  )
  return requests
}

type TestContext = ReturnType<typeof createExecutionContext>

function api(path: string, cookie: string, ctx?: TestContext, origin = AIRMETA) {
  return app.fetch(
    new Request(`https://airkino.test/api${path}`, { headers: { cookie } }),
    { ...env, AIRMETA_ORIGIN: origin },
    ctx,
  )
}

it('reads one saved page from D1, with one foreground batch and a second deferred [spec: library/saved-list-from-instance]', async () => {
  const { userId, now, cookie } = await member(100)
  const requests = mockAirMeta()
  const list = (filter = '', ctx?: TestContext) => api(`/library/items?pageSize=100&kind=movie${filter}`, cookie, ctx)
  const ctx = createExecutionContext()
  const cold = await list('&status=saved&orderBy=savedAt+desc', ctx)
  expect(cold.status).toBe(200)
  const payload = (await cold.json()) as {
    items: Array<{ id: number; title: string; posterUrl: string }>
    pagination: unknown
  }
  expect(payload.items).toHaveLength(100)
  const withArtwork = payload.items.filter((item) => item.posterUrl)
  expect(withArtwork).toHaveLength(50)
  for (const item of withArtwork) {
    expect(item.title).toBe(`Film ${item.id}`)
    expect(item.posterUrl).toBe(`https://image.tmdb.org/t/p/w342/${item.id}.jpg`)
  }
  await waitOnExecutionContext(ctx)
  expect(requests).toEqual([
    { path: '/v1/batch', size: 50 },
    { path: '/v1/batch', size: 50 },
  ])

  requests.length = 0
  const warm = await list('&status=saved&orderBy=savedAt+desc')
  expect(warm.status).toBe(200)
  const kept = (await warm.json()) as typeof payload
  expect(kept.items).toHaveLength(100)
  expect(kept.items.every((item) => item.title === `Film ${item.id}` && item.posterUrl)).toBe(true)
  expect(requests).toEqual([])

  await env.DB.batch([
    env.DB.prepare(`INSERT INTO storages
      (id, name, kind, endpoint, bucket, credentials_encrypted, is_enabled, created_at, updated_at)
      VALUES ('enabled', 'Enabled', 's3', 'https://storage.test', 'test', '', 1, 0, 0),
             ('disabled', 'Disabled', 's3', 'https://storage.test', 'test', '', 0, 0, 0)`),
    env.DB.prepare(`INSERT INTO media_files
      (id, tmdb_id, media_type, storage_id, object_key, file_name, size_bytes, quality_json, created_at, updated_at)
      VALUES ('available', 1, 'movie', 'enabled', 'film1.mkv', 'film1.mkv', 1, '{}', 0, 0),
             ('unavailable', 2, 'movie', 'disabled', 'film2.mkv', 'film2.mkv', 1, '{}', 0, 0)`),
    env.DB.prepare(`UPDATE library SET watched_at = ? WHERE user_id = ? AND tmdb_id = 2`).bind(now, userId),
  ])

  const saved = await list('&status=saved&onlyInLibrary=true')
  expect(saved.status).toBe(200)
  expect(await saved.json()).toMatchObject({ items: [{ id: 1 }], pagination: { totalItems: 1 } })
  const watched = await list('&status=watched')
  expect(watched.status).toBe(200)
  expect(await watched.json()).toMatchObject({ items: [{ id: 2 }], pagination: { totalItems: 1 } })
  expect(requests).toEqual([])
})

it('keeps Saved populated when a batch mixes successful titles, rate limits, and a missing title', async () => {
  const { cookie } = await member(100)
  const requests = mockAirMeta((id) => (id === 1 ? 404 : id <= 10 ? 429 : 200))
  const ctx = createExecutionContext()
  const list = (context?: TestContext) => api('/library/items?pageSize=100&status=saved', cookie, context)
  const cold = await list(ctx)
  expect(cold.status).toBe(200)
  const payload = (await cold.json()) as { items: Array<{ id: number; title: string; posterUrl: string | null }> }
  expect(payload.items).toHaveLength(100)
  expect(payload.items.filter((item) => item.posterUrl)).toHaveLength(40)
  expect(payload.items.find((item) => item.id === 1)).toMatchObject({ title: '1', posterUrl: null })
  expect(payload.items.find((item) => item.id === 2)).toMatchObject({ title: '2', posterUrl: null })
  await waitOnExecutionContext(ctx)
  expect(requests).toEqual([{ path: '/v1/batch', size: 50 }])

  // When the shared cooldown has expired, the failed titles still have their own retry times.
  await env.DB.prepare("DELETE FROM instance_settings WHERE key = 'metadata_busy_until'").run()
  const next = createExecutionContext()
  expect((await list(next)).status).toBe(200)
  await waitOnExecutionContext(next)
  expect(requests).toEqual([
    { path: '/v1/batch', size: 50 },
    { path: '/v1/batch', size: 50 },
  ])
  const kept = await list()
  expect(await kept.json()).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ id: 1, title: '1', posterUrl: null }),
      expect.objectContaining({ id: 2, title: '2', posterUrl: null }),
    ]),
  })
  expect(requests).toHaveLength(2)
})

it('keeps a stale title after concurrent refresh attempts and backs off after a failed refresh', async () => {
  const { cookie } = await member(1)
  const requests = mockAirMeta()
  const list = (ctx?: TestContext) => api('/library/items', cookie, ctx)
  expect((await list()).status).toBe(200)
  await env.DB.prepare('UPDATE title_summaries SET read_at = 0').run()
  const failures = mockAirMeta(() => 404)
  const contexts = [createExecutionContext(), createExecutionContext()]
  const pages = await Promise.all(contexts.map(list))
  for (const page of pages) {
    expect(page.status).toBe(200)
    expect(await page.json()).toMatchObject({ items: [expect.objectContaining({ title: 'Film 1' })] })
  }
  await Promise.all(contexts.map(waitOnExecutionContext))
  expect(failures).toEqual([{ path: '/v1/batch', size: 1 }])
  const ctx = createExecutionContext()
  expect((await list(ctx)).status).toBe(200)
  await waitOnExecutionContext(ctx)
  expect(failures).toHaveLength(1)
  expect(requests).toHaveLength(1)
})

it('keeps Downloads and Home recent titles available when the TMDB source is unavailable', async () => {
  const { userId, cookie } = await member()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO media_sources (id, description, kind, credentials_json, options_json, enabled, health_status, created_at, updated_at)
      VALUES ('broken-source', 'Unavailable TMDB', 'tmdb', '{}', '{"connection":"direct"}', 1, 'unknown', ?, ?)`).bind(
      now,
      now,
    ),
    env.DB.prepare(`INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, is_enabled, created_at, updated_at)
      VALUES ('home-storage', 'Home', 's3', 'https://storage.test', 'test', '', 1, 0, 0)`),
    env.DB.prepare(`INSERT INTO media_files (id, tmdb_id, media_type, storage_id, object_key, file_name, size_bytes, quality_json, created_at, updated_at)
      VALUES ('home-file', 1, 'movie', 'home-storage', 'film.mkv', 'film.mkv', 1, '{}', 0, 0)`),
    env.DB.prepare(`INSERT INTO downloaders (id, kind, endpoint, created_at, updated_at)
      VALUES ('home-node', 'airkino_agent', 'https://node.test', ?, ?)`).bind(now, now),
    env.DB.prepare(`INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key,
      downloader_id, spec_json, status, created_at, updated_at)
      VALUES ('home-download', ?, 'key', 'hash', 'ref', 'release', 'tmdb:movie:1', 'home-node', '{}', 'completed', ?, ?)`).bind(
      userId,
      now,
      now,
    ),
  ])
  const requests = mockAirMeta()
  const downloads = await api('/downloads?include=media', cookie)
  const recent = await api('/library/recent-titles', cookie)
  expect(downloads.status).toBe(200)
  expect(await downloads.json()).toMatchObject({ items: [expect.objectContaining({ id: 'home-download' })] })
  expect(recent.status).toBe(200)
  expect(await recent.json()).toMatchObject({ items: [expect.objectContaining({ id: 1, media: null })] })
  expect(requests).toHaveLength(0)
})
