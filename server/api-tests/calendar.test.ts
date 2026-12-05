import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function request(
  path: string,
  init?: RequestInit & { cookie?: string; env?: Record<string, string> },
  ctx?: ReturnType<typeof createExecutionContext>,
) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(
    new Request(`https://airkino.test${path}`, { ...init, headers }),
    {
      ...env,
      downloadResourceRefSecret: env.downloadResourceRefSecret || 'api-test-download-resource-ref-secret',
      ...init?.env,
    },
    ctx,
  )
}

async function signIn(id: string, role: 'admin' | 'user'): Promise<string> {
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      id,
      `${id}@airkino.test`,
      role,
      'https://issuer.airkino.test',
      `${id}-subject`,
      now,
      Date.now(),
      Date.now(),
    ),
    sessionInsert(env.DB, id, token),
  ])
  return await sessionCookie(token)
}

async function save(cookie: string, mediaKey: string) {
  const response = await request(`/api/library/items/${encodeURIComponent(mediaKey)}`, {
    method: 'PUT',
    cookie,
    body: JSON.stringify({ status: 'saved' }),
  })
  expect(response.status).toBe(200)
}

function stubTmdb() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(input.toString())
      if (url.pathname === '/3/movie/550') {
        return Response.json({
          id: 550,
          title: 'Alpha Film',
          poster_path: '/alpha.jpg',
          release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2026-12-11' }] }] },
        })
      }
      if (url.pathname === '/3/tv/1399' && !url.searchParams.has('append_to_response')) {
        return Response.json({ id: 1399, name: 'Beta Series', seasons: [{ season_number: 2, air_date: '2026-12-01' }] })
      }
      if (url.pathname === '/3/tv/1399') {
        return Response.json({
          'season/2': { episodes: [{ episode_number: 4, air_date: '2026-12-08', name: 'Four' }] },
        })
      }
      throw new Error(`Unexpected TMDB request: ${url}`)
    }),
  )
}

describe('library calendar', () => {
  it('shows each user only the release and air dates of their own library [spec: calendar/own-only]', async () => {
    const alice = await signIn('calendar-alice', 'admin')
    const bob = await signIn('calendar-bob', 'user')
    const source = await request('/api/media-sources', {
      method: 'POST',
      cookie: alice,
      body: JSON.stringify({
        description: 'TMDB',
        kind: 'tmdb',
        connection: 'direct',
        credentials: { apiKey: 'tmdb-token' },
        options: { language: 'en-US' },
        enabled: true,
      }),
    })
    expect(source.status).toBe(201)
    await save(alice, 'tmdb:movie:550')
    await save(bob, 'tmdb:tv:1399')
    stubTmdb()

    const range = '/api/library/calendar-entries?from=2026-12-01&to=2026-12-31'
    const aliceEntries = await request(range, { cookie: alice })
    expect(aliceEntries.status).toBe(200)
    expect(await aliceEntries.json()).toEqual({
      items: [
        {
          id: 'tmdb:movie:550:theatrical',
          type: 'release',
          kind: 'movie',
          date: '2026-12-11',
          mediaKey: 'tmdb:movie:550',
          tmdbId: 550,
          title: 'Alpha Film',
          posterUrl: 'https://image.tmdb.org/t/p/w154/alpha.jpg',
          status: 'saved',
          release: 'theatrical',
        },
      ],
    })

    const bobEntries = await request(range, { cookie: bob })
    expect(bobEntries.status).toBe(200)
    expect(await bobEntries.json()).toEqual({
      items: [
        {
          id: 'tmdb:tv:1399:s2e4',
          type: 'episode',
          kind: 'series',
          date: '2026-12-08',
          mediaKey: 'tmdb:tv:1399',
          tmdbId: 1399,
          title: 'Beta Series',
          posterUrl: null,
          status: 'saved',
          seasonNumber: 2,
          episodeNumber: 4,
          episodeTitle: 'Four',
          seasonFinale: false,
          airTime: null,
        },
      ],
    })
  })

  it('reuses and refreshes schedules for a large library [spec: calendar/large-library, calendar/reuse-schedules, calendar/background-refresh]', async () => {
    const userId = 'calendar-large-library'
    const cookie = await signIn(userId, 'admin')
    const source = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'TMDB',
        kind: 'tmdb',
        connection: 'direct',
        credentials: { apiKey: 'tmdb-token' },
        options: { language: 'en-US' },
        enabled: true,
      }),
    })
    expect(source.status).toBe(201)

    const tmdbIds = Array.from({ length: 101 }, (_, index) => 1000 + index)
    await env.DB.batch([
      ...tmdbIds.map((tmdbId) =>
        env.DB.prepare(
          `INSERT INTO library (id, user_id, media_key, kind, tmdb_id, saved_at, created_at, updated_at)
           VALUES (?, ?, ?, 'movie', ?, '2026-12-01', '2026-12-01', '2026-12-01')`,
        ).bind(`${userId}-${tmdbId}`, userId, `tmdb:movie:${tmdbId}`, tmdbId),
      ),
      env.DB.prepare(
        `INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, created_at, updated_at)
         VALUES ('calendar-storage', 'Calendar', 's3', 'https://s3.test', 'media', 'encrypted', 1, 1)`,
      ),
      env.DB.prepare(
        `INSERT INTO media_files
           (id, tmdb_id, media_type, storage_id, object_key, file_name, size_bytes, quality_json, created_at, updated_at)
         VALUES ('calendar-film', 1100, 'movie', 'calendar-storage', 'film.mkv', 'film.mkv', 1, '{}', 1, 1)`,
      ),
    ])
    const fetchSchedule = vi.fn(async (input: string | URL) => {
      const url = new URL(input.toString())
      const match = /^\/3\/movie\/(\d+)$/.exec(url.pathname)
      if (!match) throw new Error(`Unexpected TMDB request: ${url}`)
      const id = Number(match[1])
      const date = { 1000: '2026-12-11', 1001: '2026-11-01', 1100: '2026-12-12' }[id] ?? '2026-10-01'
      return Response.json({
        id,
        title: `Film ${id}`,
        release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: date }] }] },
      })
    })
    vi.stubGlobal('fetch', fetchSchedule)
    const movieReads = () =>
      fetchSchedule.mock.calls.filter(([input]) => new URL(input.toString()).pathname.startsWith('/3/movie/')).length

    const entries = await request('/api/library/calendar-entries?from=2026-12-01&to=2026-12-31', { cookie })
    expect(entries.status).toBe(200)
    expect(await entries.json()).toMatchObject({
      items: [
        { tmdbId: 1000, date: '2026-12-11', status: 'saved' },
        { tmdbId: 1100, date: '2026-12-12', status: 'available' },
      ],
    })

    expect(movieReads()).toBe(101)
    await env.DB.prepare(
      `INSERT INTO media_files
         (id, tmdb_id, media_type, storage_id, object_key, file_name, size_bytes, quality_json, created_at, updated_at)
       VALUES ('calendar-new-film', 1001, 'movie', 'calendar-storage', 'new.mkv', 'new.mkv', 1, '{}', 1, 1)`,
    ).run()
    const previous = await request('/api/library/calendar-entries?from=2026-11-01&to=2026-11-30', { cookie })
    expect(previous.status).toBe(200)
    expect(await previous.json()).toMatchObject({
      items: [{ tmdbId: 1001, date: '2026-11-01', status: 'available' }],
    })
    expect(movieReads()).toBe(101)

    const previousMonth = '/api/library/calendar-entries?from=2026-11-01&to=2026-11-30'
    await env.DB.prepare("UPDATE calendar_schedule_snapshots SET updated_at = ? WHERE json_extract(key, '$[1]') = ?")
      .bind(Date.now() - 25 * 60 * 60 * 1000, 'tmdb:movie:1001')
      .run()
    let releaseSchedule!: (response: Response) => void
    const nextSchedule = new Promise<Response>((resolve) => {
      releaseSchedule = resolve
    })
    let started!: () => void
    const refreshStarted = new Promise<void>((resolve) => {
      started = resolve
    })
    fetchSchedule.mockImplementationOnce(() => {
      started()
      return nextSchedule
    })
    const ctx = createExecutionContext()
    try {
      const stale = await request(previousMonth, { cookie }, ctx)
      expect(stale.status).toBe(200)
      expect(await stale.json()).toMatchObject({ items: [{ tmdbId: 1001, date: '2026-11-01' }] })
      await refreshStarted
      expect(movieReads()).toBe(102)
    } finally {
      releaseSchedule(Response.json({ id: 1001, title: 'Film 1001', release_date: '2026-11-02' }))
      await waitOnExecutionContext(ctx)
    }
    const refreshed = await request(previousMonth, { cookie })
    expect(refreshed.status).toBe(200)
    expect(await refreshed.json()).toMatchObject({ items: [{ tmdbId: 1001, date: '2026-11-02' }] })
    expect(movieReads()).toBe(102)
  })

  it('gives an episode the time TVmaze says it airs, read through AirMeta [spec: calendar/air-time]', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z'), toFake: ['Date'] })
    const airmeta = 'https://airmeta-calendar.airkino.test'
    const cookie = await signIn('calendar-dave', 'admin')
    const source = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'TMDB',
        kind: 'tmdb',
        connection: 'direct',
        credentials: { apiKey: 'tmdb-token' },
        options: { language: 'en-US' },
        enabled: true,
      }),
    })
    expect(source.status).toBe(201)
    await save(cookie, 'tmdb:tv:1399')
    const tvmaze: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString())
        if (url.origin === airmeta) {
          tvmaze.push(`${url.pathname}${url.search}`)
          if (url.pathname === '/v1/providers') {
            return Response.json({ providers: ['tmdb', 'tvmaze'].map((id) => ({ id, basePath: `/v1/${id}` })) })
          }
          if (url.pathname === '/v1/tvmaze/lookup/shows' && url.searchParams.get('thetvdb') === '121361') {
            return new Response(null, { status: 301, headers: { Location: 'https://api.tvmaze.com/shows/82' } })
          }
          if (url.pathname === '/v1/tvmaze/shows/82/episodes') {
            return Response.json([{ season: 2, number: 4, airstamp: '2026-12-08T01:00:00+00:00' }])
          }
          return new Response('not found', { status: 404 })
        }
        if (url.pathname === '/3/tv/1399' && !url.searchParams.has('append_to_response')) {
          return Response.json({
            id: 1399,
            name: 'Beta Series',
            seasons: [{ season_number: 2, air_date: '2026-12-01' }],
          })
        }
        if (url.pathname === '/3/tv/1399') {
          expect(url.searchParams.get('append_to_response')).toBe('season/2,external_ids')
          return Response.json({
            'season/2': { episodes: [{ episode_number: 4, air_date: '2026-12-07', name: 'Four' }] },
            external_ids: { tvdb_id: 121361, imdb_id: 'tt0944947' },
          })
        }
        throw new Error(`Unexpected request: ${url}`)
      }),
    )

    const entries = await request('/api/library/calendar-entries?from=2026-12-01&to=2026-12-31', {
      cookie,
      env: { AIRMETA_ORIGIN: airmeta },
    })
    expect(entries.status).toBe(200)
    expect(await entries.json()).toMatchObject({
      items: [{ id: 'tmdb:tv:1399:s2e4', date: '2026-12-07', airTime: '2026-12-08T01:00:00.000Z' }],
    })
    expect(tvmaze).toEqual(['/v1/providers', '/v1/tvmaze/lookup/shows?thetvdb=121361', '/v1/tvmaze/shows/82/episodes'])
  })

  it('deduplicates concurrent refreshes across rapid month flips without delaying responses [spec: calendar/one-refresh]', async () => {
    const airmeta = 'https://airmeta-one-refresh.airkino.test'
    const userId = 'calendar-one-refresh'
    const cookie = await signIn(userId, 'user')
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-05T10:00:00Z'))
    const staleAt = Date.now() - 25 * 60 * 60 * 1000
    const q4 = { from: '2026-10-01', to: '2026-12-31' }
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO library (id, user_id, media_key, kind, tmdb_id, saved_at, created_at, updated_at)
         VALUES ('or-m1', ?, 'tmdb:movie:201', 'movie', 201, '2026-10-01', '2026-10-01', '2026-10-01'),
                ('or-m2', ?, 'tmdb:movie:202', 'movie', 202, '2026-10-01', '2026-10-01', '2026-10-01'),
                ('or-tv1', ?, 'tmdb:tv:301', 'tv', 301, '2026-10-01', '2026-10-01', '2026-10-01')`,
      ).bind(userId, userId, userId),
      env.DB.prepare(
        `INSERT INTO calendar_schedule_snapshots (key, schedule, updated_at, retry_at, failure_count)
         VALUES (?, ?, ?, 0, 0), (?, ?, ?, 0, 0), (?, ?, ?, 0, 0)`,
      ).bind(
        JSON.stringify([`${airmeta}/v1/tmdb`, 'tmdb:movie:201', null]),
        JSON.stringify({
          title: 'Oct Film',
          posterUrl: null,
          animation: false,
          releases: [{ date: '2026-10-10', release: 'theatrical' }],
          episodes: [],
          externalIds: null,
        }),
        staleAt,
        JSON.stringify([`${airmeta}/v1/tmdb`, 'tmdb:movie:202', null]),
        JSON.stringify({
          title: 'Nov Film',
          posterUrl: null,
          animation: false,
          releases: [{ date: '2026-11-15', release: 'theatrical' }],
          episodes: [],
          externalIds: null,
        }),
        staleAt,
        JSON.stringify([`${airmeta}/v1/tmdb`, 'tmdb:tv:301', q4]),
        JSON.stringify({
          title: 'Dec Show',
          posterUrl: null,
          animation: false,
          releases: [],
          episodes: [
            { date: '2026-12-05', seasonNumber: 1, episodeNumber: 1, episodeTitle: 'Old', seasonFinale: false },
          ],
          externalIds: null,
          airTimes: {},
        }),
        staleAt,
      ),
    ])

    let releaseBatch!: () => void
    const batchGate = new Promise<void>((resolve) => {
      releaseBatch = resolve
    })
    const batchCalls: string[][] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input.toString())
        if (url.origin !== airmeta) throw new Error(`Unexpected request: ${url}`)
        if (url.pathname === '/v1/providers') {
          return Response.json({ providers: [{ id: 'tmdb', basePath: '/v1/tmdb' }] })
        }
        if (url.pathname === '/v1/batch') {
          const body = JSON.parse(String(init?.body)) as { requests: Array<{ path: string }> }
          batchCalls.push(body.requests.map((item) => item.path))
          await batchGate
          return Response.json({
            responses: body.requests.map(({ path }) => {
              if (path.includes('movie/201')) {
                return { status: 200, body: { id: 201, title: 'Oct Film', release_date: '2026-10-12' } }
              }
              if (path.includes('movie/202')) {
                return { status: 200, body: { id: 202, title: 'Nov Film', release_date: '2026-11-16' } }
              }
              if (path.includes('tv/301') && path.includes('append_to_response')) {
                return {
                  status: 200,
                  body: {
                    'season/1': { episodes: [{ episode_number: 1, air_date: '2026-12-06', name: 'New' }] },
                    external_ids: {},
                  },
                }
              }
              if (path.includes('tv/301')) {
                return {
                  status: 200,
                  body: { id: 301, name: 'Dec Show', seasons: [{ season_number: 1, air_date: '2026-10-01' }] },
                }
              }
              return { status: 404, body: null }
            }),
          })
        }
        throw new Error(`Unexpected AirMeta request: ${url}`)
      }),
    )

    const months = [
      '/api/library/calendar-entries?from=2026-10-01&to=2026-10-31',
      '/api/library/calendar-entries?from=2026-11-01&to=2026-11-30',
      '/api/library/calendar-entries?from=2026-12-01&to=2026-12-31',
      '/api/library/calendar-entries?from=2026-10-01&to=2026-10-31',
    ]
    const contexts = months.map(() => createExecutionContext())
    try {
      // All 4 requests return immediately while the AirMeta batch is still blocked on batchGate.
      const responses = await Promise.all(
        months.map((path, index) => request(path, { cookie, env: { AIRMETA_ORIGIN: airmeta } }, contexts[index])),
      )
      expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200])
      const payloads = await Promise.all(responses.map((response) => response.json()))
      expect(payloads[0]).toMatchObject({ items: [{ tmdbId: 201, date: '2026-10-10' }] })
      expect(payloads[1]).toMatchObject({ items: [{ tmdbId: 202, date: '2026-11-15' }] })
      expect(payloads[2]).toMatchObject({ items: [{ tmdbId: 301, date: '2026-12-05' }] })
      expect(payloads[3]).toMatchObject({ items: [{ tmdbId: 201, date: '2026-10-10' }] })
    } finally {
      releaseBatch()
      await Promise.all(contexts.map((ctx) => waitOnExecutionContext(ctx)))
    }

    // Exactly one refresh run: first round reads 201, 202, 301 once; second round reads 301's season once.
    const firstRoundPaths = batchCalls[0] ?? []
    expect(batchCalls).toHaveLength(2)
    expect(firstRoundPaths.filter((path) => path.includes('movie/201'))).toHaveLength(1)
    expect(firstRoundPaths.filter((path) => path.includes('movie/202'))).toHaveLength(1)
    expect(firstRoundPaths.filter((path) => path.includes('tv/301'))).toHaveLength(1)

    // Subsequent read serves the refreshed dates from D1 without calling AirMeta again.
    const after = await request('/api/library/calendar-entries?from=2026-12-01&to=2026-12-31', {
      cookie,
      env: { AIRMETA_ORIGIN: airmeta },
    })
    expect(after.status).toBe(200)
    expect(await after.json()).toMatchObject({ items: [{ tmdbId: 301, date: '2026-12-06' }] })
    expect(batchCalls).toHaveLength(2)
  })

  it('requires a session and a bounded, ordered range', async () => {
    expect((await request('/api/library/calendar-entries?from=2026-12-01&to=2026-12-31')).status).toBe(401)

    const cookie = await signIn('calendar-carol', 'user')
    for (const query of [
      '',
      'from=2026-12-01',
      'from=2026-12-31&to=2026-12-01',
      'from=2026-12-01&to=2027-02-15',
      'from=2026-12-01&to=2026-13-01',
    ]) {
      const response = await request(`/api/library/calendar-entries?${query}`, { cookie })
      expect(response.status, query).toBe(422)
      expect(response.headers.get('content-type'), query).toContain('application/problem+json')
    }

    const empty = await request('/api/library/calendar-entries?from=2026-12-01&to=2027-01-31', { cookie })
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual({ items: [] })
  })
})
