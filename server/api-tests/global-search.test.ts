import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { SEARCH_GROUPS, SEARCH_STREAM_TYPE, searchLineSchema } from '@shared/global-search'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://search.airkino.test'

afterEach(() => vi.unstubAllGlobals())

async function search(scope: string) {
  const token = crypto.randomUUID()
  const id = crypto.randomUUID()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Member', ?, 'user', 0, 'https://issuer.airkino.test', ?, ?, ?, ?)`,
    ).bind(id, `${id}@airkino.test`, id, new Date(now).toISOString(), now, now),
    sessionInsert(env.DB, id, token),
  ])
  const cookie = await sessionCookie(token)
  return app.fetch(
    new Request(`https://airkino.test/api/search?q=dune&scope=${scope}&language=en-US`, { headers: { cookie } }),
    {
      ...env,
      AIRMETA_ORIGIN: AIRMETA,
    },
  )
}

const tmdbSearch = {
  page: 1,
  total_pages: 1,
  total_results: 1,
  results: [{ media_type: 'movie', id: 1, title: 'Dune', original_title: 'Dune', genre_ids: [12] }],
}

it('contacts only the screen catalog for a media search [spec: search/scope-only]', async () => {
  const reads: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const path = new URL(input.toString()).pathname
      reads.push(path)
      if (path === '/v1/tmdb/search/multi') return Response.json(tmdbSearch)
      if (/^\/v1\/tmdb\/genre\/(movie|tv)\/list$/.test(path)) {
        return Response.json({ genres: [{ id: 12, name: 'Adventure' }] })
      }
      throw new Error(`Unexpected upstream request ${path}`)
    }),
  )
  const response = await search('media')
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe(SEARCH_STREAM_TYPE)
  expect(await readGroups(response)).toMatchObject([
    { group: 'media', count: 1, items: [{ title: 'Dune', genres: ['Adventure'], held: false }] },
  ])
  expect(reads.filter((path) => !path.includes('/genre/'))).toEqual(['/v1/tmdb/search/multi'])
  for (const kind of ['movie', 'tv']) {
    expect(reads.filter((path) => path === `/v1/tmdb/genre/${kind}/list`).length).toBeLessThanOrEqual(1)
  }
})

it('searches every group with shared reference reads and one artwork batch per music group', async () => {
  const reads: string[] = []
  const batches: string[][] = []
  const mbid = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`
  const albums = Array.from({ length: 6 }, (_, i) => ({
    id: mbid(i + 1),
    title: `Album ${i}`,
    'primary-type': 'Album',
    'artist-credit': [{ name: 'Example' }],
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const path = new URL(input.toString()).pathname
      reads.push(path)
      switch (path) {
        case '/v1/providers':
          return Response.json({
            providers: ['tmdb', 'musicbrainz', 'coverartarchive', 'openlibrary', 'deezer'].map((id) => ({
              id,
              name: id,
              basePath: `/v1/${id}`,
            })),
          })
        case '/v1/tmdb/search/multi':
          return Response.json(tmdbSearch)
        case '/v1/tmdb/genre/movie/list':
        case '/v1/tmdb/genre/tv/list':
          return Response.json({ genres: [] })
        case '/v1/tmdb/search/person':
          return Response.json({ results: [] })
        case '/v1/musicbrainz/release-group':
          return Response.json({ 'release-groups': albums })
        case '/v1/musicbrainz/artist':
          return Response.json({ artists: albums.map((album) => ({ id: album.id, name: album.title })) })
        case '/v1/musicbrainz/recording':
          return Response.json({
            recordings: albums.map((album) => ({
              id: album.id,
              title: album.title,
              'artist-credit': [{ name: 'Example' }],
              releases: [{ id: album.id, title: album.title, 'release-group': album }],
            })),
          })
        case '/v1/openlibrary/search.json':
          return Response.json({ numFound: 0, docs: [] })
        case '/v1/batch': {
          const { requests } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
          batches.push(requests.map((read) => read.path))
          // A miss in the advanced album search must not trigger another batch.
          return Response.json({ responses: requests.map(() => ({ status: 200, body: { data: [] } })) })
        }
        default:
          throw new Error(`Unexpected upstream request ${path}`)
      }
    }),
  )

  const groups = await readGroups(await search('all'))
  expect(groups.map((line) => line.group).sort()).toEqual([...SEARCH_GROUPS].sort())
  expect(groups.every((line) => 'items' in line)).toBe(true)
  for (const group of ['music', 'artists', 'songs']) {
    expect(groups.find((line) => line.group === group)).toMatchObject({ count: 6 })
  }
  expect(batches.map((batch) => batch.length)).toEqual([4, 4, 4])
  expect(batches.flat().filter((path) => path.includes('search/artist?'))).toHaveLength(4)
  expect(reads.filter((path) => path === '/v1/providers')).toHaveLength(1)
  for (const kind of ['movie', 'tv']) {
    expect(reads.filter((path) => path === `/v1/tmdb/genre/${kind}/list`).length).toBeLessThanOrEqual(1)
  }
})

async function readGroups(response: Response) {
  const body = new TextDecoder().decode(await response.arrayBuffer())
  expect(body.endsWith('\n')).toBe(true)
  return body
    .trimEnd()
    .split('\n')
    .map((line) => searchLineSchema.parse(JSON.parse(line)))
}
