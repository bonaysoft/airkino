import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://title-summaries.airkino.test'

afterEach(() => vi.unstubAllGlobals())

it('reads one saved page from D1, with two batches on a cold page [spec: library/saved-list-from-instance]', async () => {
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
    ...Array.from({ length: 100 }, (_, index) =>
      env.DB.prepare(`INSERT INTO library
        (id, user_id, media_key, kind, tmdb_id, saved_at, created_at, updated_at)
        VALUES (?, ?, ?, 'movie', ?, ?, ?, ?)`).bind(
        `saved-${index}`,
        userId,
        `tmdb:movie:${index + 1}`,
        index + 1,
        now,
        now,
        now,
      ),
    ),
  ])
  const requests: Array<{ path: string; size: number }> = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input.toString())
      const body = init?.body ? (JSON.parse(String(init.body)) as { requests: Array<{ path: string }> }) : undefined
      requests.push({ path: url.pathname, size: body?.requests.length ?? 0 })
      if (url.pathname !== '/v1/batch' || !body || init?.method !== 'POST') return new Response(null, { status: 500 })
      return Response.json({
        responses: body.requests.map(({ path }) => {
          const id = Number(new URL(path, AIRMETA).pathname.split('/').pop())
          return {
            status: 200,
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
  const cookie = await sessionCookie(token)
  const list = (filter = '') =>
    app.fetch(
      new Request(`https://airkino.test/api/library/items?pageSize=100&kind=movie${filter}`, {
        headers: { cookie },
      }),
      { ...env, AIRMETA_ORIGIN: AIRMETA },
    )

  const cold = await list('&status=saved&orderBy=savedAt+desc')
  expect(cold.status).toBe(200)
  const payload = (await cold.json()) as {
    items: Array<{ id: number; title: string; posterUrl: string }>
    pagination: unknown
  }
  expect(payload.items).toHaveLength(100)
  for (const item of payload.items) {
    expect(item.title).toBe(`Film ${item.id}`)
    expect(item.posterUrl).toBe(`https://image.tmdb.org/t/p/w342/${item.id}.jpg`)
  }
  expect(requests).toEqual([
    { path: '/v1/batch', size: 50 },
    { path: '/v1/batch', size: 50 },
  ])

  requests.length = 0
  const warm = await list('&status=saved&orderBy=savedAt+desc')
  expect(warm.status).toBe(200)
  expect(await warm.json()).toEqual(payload)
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
