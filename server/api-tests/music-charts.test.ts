import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { holdMetadataCooldown } from '@server/usecases/metadata-cooldown'
import { refreshMusicChartSnapshots } from '@server/usecases/music-charts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://music-charts-snapshot.airkino.test'
const RECORDING_MBID = 'f1a6a40f-78f5-4918-968d-f64363bae94c'
const RELEASE_GROUP_MBID = '48117b90-a16e-34ca-a514-19c702df1158'

afterEach(() => vi.unstubAllGlobals())

function testEnv() {
  return { ...env, AIRMETA_ORIGIN: AIRMETA }
}

function request(path: string, cookie: string, ctx?: ExecutionContext) {
  return app.fetch(new Request(`https://airkino.test${path}`, { headers: { cookie } }), testEnv(), ctx)
}

async function signIn(role: 'admin' | 'user'): Promise<string> {
  const id = `${role}-${crypto.randomUUID()}`
  const token = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(id, role, `${id}@airkino.test`, role, id, new Date(now).toISOString(), now, now),
    sessionInsert(env.DB, id, token),
  ])
  return sessionCookie(token)
}

function stubAirMeta(reads: string[], beforeBatch?: (paths: string[]) => Promise<Response | undefined>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      if (url.origin !== AIRMETA) return new Response('unexpected', { status: 404 })
      reads.push(url.pathname)
      if (url.pathname === '/v1/providers') {
        return Response.json({
          providers: [
            { id: 'deezer', name: 'Deezer', basePath: '/v1/deezer' },
            { id: 'applemusic', name: 'Apple Music', basePath: '/v1/applemusic' },
            { id: 'kworb', name: 'kworb.net', basePath: '/v1/kworb' },
            { id: 'coverartarchive', name: 'Cover Art Archive', basePath: '/v1/coverartarchive' },
          ],
        })
      }
      if (url.pathname === '/v1/batch') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { requests: { path: string }[] }
        const override = await beforeBatch?.(body.requests.map(({ path }) => path))
        if (override) return override
        const responses = body.requests.map(({ path }) => {
          if (path.startsWith('/v1/deezer/chart/0/albums')) {
            return {
              status: 200,
              body: {
                total: 2,
                data: [
                  {
                    id: 302127,
                    type: 'album',
                    title: 'Discovery',
                    record_type: 'album',
                    release_date: '2001-03-07',
                    cover_big: 'https://cdn.deezer.test/discovery-500.jpg',
                    cover_xl: 'https://cdn.deezer.test/discovery-1000.jpg',
                    artist: { id: 27, name: 'Daft Punk' },
                  },
                  {
                    id: 302128,
                    type: 'album',
                    title: 'Homework',
                    record_type: 'album',
                    release_date: '1997-01-20',
                    cover_big: 'https://cdn.deezer.test/homework-500.jpg',
                    cover_xl: 'https://cdn.deezer.test/homework-1000.jpg',
                    artist: { id: 27, name: 'Daft Punk' },
                  },
                ],
              },
            }
          }
          if (path.startsWith('/v1/deezer/chart/152/albums')) {
            return {
              status: 200,
              body: {
                total: 1,
                data: [
                  {
                    id: 9001,
                    type: 'album',
                    title: 'OK Computer',
                    record_type: 'album',
                    release_date: '1997-05-21',
                    cover_big: 'https://cdn.deezer.test/ok-500.jpg',
                    cover_xl: 'https://cdn.deezer.test/ok-1000.jpg',
                    artist: { id: 399, name: 'Radiohead' },
                  },
                ],
              },
            }
          }
          if (path.startsWith('/v1/applemusic/us/music/most-played/100/albums.json')) {
            return {
              status: 200,
              body: {
                feed: {
                  results: [
                    {
                      id: '1440857781',
                      name: 'GNX',
                      artistName: 'Kendrick Lamar',
                      releaseDate: '2024-11-22',
                      artworkUrl100: 'https://mzstatic.test/gnx/100x100bb.jpg',
                    },
                  ],
                },
              },
            }
          }
          if (path.startsWith('/v1/kworb/spotify/country/jp_daily.html')) {
            return {
              status: 200,
              body: {
                period: 'daily',
                date: '2026-12-05',
                entries: [
                  {
                    rank: 1,
                    move: 2,
                    entry: null,
                    trackId: '4GvJskA0Jn4NorP2YWxuaf',
                    title: 'Idol',
                    artists: [{ name: 'YOASOBI' }],
                    periods: 10,
                    peak: 1,
                    streams: 500000,
                  },
                ],
              },
            }
          }
          if (path.startsWith('/v1/ids/deezer/album/302127')) {
            return { status: 200, body: { musicbrainz: { releaseGroup: RELEASE_GROUP_MBID } } }
          }
          if (path.startsWith('/v1/ids/spotify/track/4GvJskA0Jn4NorP2YWxuaf')) {
            return {
              status: 200,
              body: { musicbrainz: { recording: RECORDING_MBID, releaseGroup: RELEASE_GROUP_MBID } },
            }
          }
          if (path.startsWith('/v1/ids/')) {
            return { status: 404, body: null }
          }
          if (path.startsWith(`/v1/coverartarchive/release-group/${RELEASE_GROUP_MBID}`)) {
            return { status: 307, body: null }
          }
          return { status: 404, body: null }
        })
        return Response.json({ responses })
      }
      return new Response('unexpected', { status: 404 })
    }),
  )
}

describe('music charts served from kept snapshots [spec: music/charts-from-snapshot]', () => {
  it('serves refreshed charts and Admin source samples from D1 with zero AirMeta requests', async () => {
    const member = await signIn('user')
    const admin = await signIn('admin')
    const airMetaReads: string[] = []
    stubAirMeta(airMetaReads)

    const deps = createDeps(testEnv())
    let offset = 8 * 86_400_000
    for (const path of [
      '/api/charts/albums-top/entries',
      '/api/charts/albums-country/entries?country=us',
      '/api/charts/songs-spotify/entries?country=jp',
    ]) {
      const response = await request(path, member)
      expect(response.status).toBe(200)
      expect(await refreshMusicChartSnapshots(deps, { now: () => Date.now() + offset })).toMatchObject({ refreshed: 1 })
      offset += 60_000
    }
    expect(airMetaReads.length).toBeGreaterThan(0)

    // Clear the recorded reads and replace fetch with a hard trap: any AirMeta read fails the test.
    airMetaReads.length = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        airMetaReads.push(input instanceof Request ? input.url : input.toString())
        throw new Error(`Unexpected AirMeta request: ${String(input)}`)
      }),
    )

    const deezerRes = await request('/api/charts/albums-top/entries?page=1&pageSize=1', member)
    expect(deezerRes.status).toBe(200)
    expect(await deezerRes.json()).toMatchObject({
      items: [
        {
          rank: 1,
          item: {
            mediaKey: 'deezer:album:302127',
            pageKey: `musicbrainz:release-group:${RELEASE_GROUP_MBID}`,
            title: 'Discovery',
            thumbnailUrl: 'https://cdn.deezer.test/discovery-500.jpg',
          },
        },
      ],
      pagination: { page: 1, pageSize: 1, totalItems: 2, totalPages: 2 },
    })

    const spotifyRes = await request('/api/charts/songs-spotify/entries?country=jp&page=1&pageSize=20', member)
    expect(spotifyRes.status).toBe(200)
    expect(await spotifyRes.json()).toMatchObject({
      items: [
        {
          rank: 1,
          item: {
            mediaKey: 'kworb:track:4GvJskA0Jn4NorP2YWxuaf',
            pageKey: `musicbrainz:recording:${RECORDING_MBID}`,
            title: 'Idol',
            thumbnailUrl: `https://coverartarchive.org/release-group/${RELEASE_GROUP_MBID}/front-500`,
            standing: { move: 2 },
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 },
    })

    // Admin › Sources sample cards for chart sources read the kept snapshots with zero AirMeta requests.
    for (const [provider, expectedTitle] of [
      ['deezer', 'Discovery'],
      ['applemusic', 'GNX'],
      ['kworb', 'Idol'],
    ] as const) {
      const sampleRes = await request(`/api/metadata/samples/${provider}`, admin)
      expect(sampleRes.status).toBe(200)
      expect(await sampleRes.json()).toMatchObject({ ok: true, provider, title: expectedTitle })
    }

    expect(airMetaReads).toEqual([])
  })

  it('returns a retryable error during a cold chart failure backoff', async () => {
    const member = await signIn('user')
    const reads: string[] = []
    stubAirMeta(reads)
    const deps = createDeps(testEnv())
    const path = '/api/charts/artists-top/entries'
    expect((await request(path, member)).status).toBe(502)
    expect(await deps.musicChartSnapshotsRepo?.get({ chartId: 'artists-top', scope: '0' })).toMatchObject({
      consecutiveFailures: 1,
      refreshedAt: null,
    })
    reads.length = 0
    expect((await request(path, member)).status).toBe(502)
    expect(reads).toEqual([])
  })
})

it('shares the list build across identical cold requests while another chart can finish', async () => {
  const member = await signIn('user')
  const reads: string[] = []
  let markStarted!: () => void
  let releaseBatch!: () => void
  const started = new Promise<void>((resolve) => {
    markStarted = resolve
  })
  const release = new Promise<void>((resolve) => {
    releaseBatch = resolve
  })
  let chartReads = 0
  stubAirMeta(reads, async (paths) => {
    if (!paths.some((path) => path.startsWith('/v1/deezer/chart/152/albums'))) return
    chartReads += 1
    markStarted()
    await release
    return undefined
  })
  const path = '/api/charts/albums-top/entries?genre=152&pageSize=20'
  const first = request(path, member)
  await started
  const sameChart = Array.from({ length: 5 }, () => request(path, member))
  try {
    const different = await request('/api/charts/albums-top/entries', member)
    expect(await different.json()).toMatchObject({ items: [{ item: { title: 'Discovery' } }, expect.any(Object)] })
  } finally {
    releaseBatch()
  }
  for (const response of await Promise.all([first, ...sameChart])) {
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ items: [{ item: { title: 'OK Computer' } }] })
  }
  expect(chartReads).toBe(1)
})

it('saves and serves a paid list when another request starts the cooldown', async () => {
  const member = await signIn('user')
  const deps = createDeps(testEnv())
  const reads: string[] = []
  stubAirMeta(reads, async (paths) => {
    if (paths.some((path) => path.startsWith('/v1/deezer/chart/152/albums')))
      await holdMetadataCooldown(deps, 60, Date.now())
    return undefined
  })
  const path = '/api/charts/albums-top/entries?genre=152&pageSize=20'
  const first = await request(path, member)
  expect(first.status).toBe(200)
  expect(await first.json()).toMatchObject({ items: [{ item: { title: 'OK Computer' } }] })
  reads.length = 0
  const kept = await request(path, member)
  expect(await kept.json()).toMatchObject({ items: [{ item: { title: 'OK Computer' } }] })
  expect((await request('/api/charts/songs-top/entries?genre=113', member)).status).toBe(502)
  expect(reads).toEqual([])
})

it.each([
  false,
  true,
])('serves every row and its chart artwork when ID matching receives 429 (nested=%s)', async (nested) => {
  const member = await signIn('user')
  const reads: string[] = []
  let idBatches = 0
  stubAirMeta(reads, async (paths) => {
    if (!paths.some((path) => path.startsWith('/v1/ids/'))) return
    idBatches += 1
    return nested
      ? Response.json({ responses: paths.map(() => ({ status: 429, body: null })) })
      : new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  })
  const path = '/api/charts/albums-top/entries'
  const expected = {
    items: [
      {
        item: {
          title: 'Discovery',
          pageKey: 'deezer:album:302127',
          thumbnailUrl: 'https://cdn.deezer.test/discovery-500.jpg',
        },
      },
      {
        item: {
          title: 'Homework',
          pageKey: 'deezer:album:302128',
          thumbnailUrl: 'https://cdn.deezer.test/homework-500.jpg',
        },
      },
    ],
  }
  const first = await request(path, member)
  expect(first.status).toBe(200)
  expect(await first.json()).toMatchObject(expected)
  expect(reads.filter((path) => path === '/v1/batch')).toHaveLength(1)
  expect(idBatches).toBe(0)

  await env.DB.prepare("UPDATE music_chart_snapshots SET next_refresh_at = 0 WHERE chart_id = 'albums-top'").run()
  const ctx = createExecutionContext()
  const stale = await request(path, member, ctx)
  expect(stale.status).toBe(200)
  expect(await stale.json()).toMatchObject(expected)
  await waitOnExecutionContext(ctx)
  expect(idBatches).toBe(1)
  const saved = await request(path, member)
  expect(await saved.json()).toMatchObject(expected)
  expect(await env.DB.prepare("SELECT 1 FROM instance_settings WHERE key = 'metadata_busy_until'").first()).toBeNull()
})

it('keeps Home passive and the idle scheduled chart pass to one D1 query', async () => {
  const member = await signIn('user')
  const reads: string[] = []
  stubAirMeta(reads)
  const ctx = createExecutionContext()
  const response = await request('/api/charts/albums-top/entries?snapshot=kept', member, ctx)
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ items: [] })
  await waitOnExecutionContext(ctx)

  const statements: string[] = []
  const DB = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => {
          statements.push(sql)
          return target.prepare(sql)
        }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const deps = createDeps({ ...testEnv(), DB })
  expect(await refreshMusicChartSnapshots(deps)).toMatchObject({ acquired: false })
  expect(statements).toHaveLength(1)
  expect(statements[0]).toContain('music_chart_snapshots')
  expect(reads).toEqual([])

  const now = Date.now()
  await deps.musicChartSnapshotsRepo?.enqueue({ chartId: 'albums-top', scope: '0' }, crypto.randomUUID(), now)
  await deps.dispatchLanesRepo.acquire(
    'music-chart-snapshots',
    'other-run',
    new Date(now).toISOString(),
    new Date(now + 60_000).toISOString(),
  )
  statements.length = 0
  expect(await refreshMusicChartSnapshots(deps)).toMatchObject({ acquired: false })
  expect(statements).toHaveLength(1)
  expect(reads).toEqual([])
})
