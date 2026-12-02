import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

afterEach(() => vi.unstubAllGlobals())

function request(path: string, init?: RequestInit & { cookie?: string; env?: Record<string, string> }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    DOWNLOAD_RESOURCE_REF_SECRET: env.DOWNLOAD_RESOURCE_REF_SECRET || 'api-test-download-resource-ref-secret',
    ...init?.env,
  })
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
        mode: 'custom',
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

  it('gives an episode the time TVmaze says it airs, read through AirMeta [spec: calendar/air-time]', async () => {
    const airmeta = 'https://airmeta-calendar.airkino.test'
    const cookie = await signIn('calendar-dave', 'admin')
    const source = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'TMDB',
        kind: 'tmdb',
        mode: 'custom',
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
