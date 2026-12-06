import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { resetMetadataCloudListings } from '@server/modules/metadata/gateways/metadata-cloud'
import { resetTmdbGenreLists } from '@server/modules/metadata/providers/tmdb'
import { SEARCH_GROUPS, SEARCH_STREAM_TYPE, searchLineSchema } from '@shared/global-search'
import { afterEach, expect, it, vi } from 'vitest'
import { sessionCookie, sessionInsert } from './sessions'

const AIRMETA = 'https://search.airkino.test'

afterEach(() => {
  resetMetadataCloudListings()
  resetTmdbGenreLists()
  vi.unstubAllGlobals()
})

async function search(scope: string, options: { signal?: AbortSignal; statements?: string[] } = {}) {
  const DB = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare') {
        return (sql: string) => {
          options.statements?.push(sql)
          return target.prepare(sql)
        }
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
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
    new Request(`https://airkino.test/api/search?q=dune&scope=${scope}&language=en-US`, {
      headers: { cookie },
      signal: options.signal,
    }),
    {
      ...env,
      DB,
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

it('contacts only the selected catalog and its dependencies [spec: search/scope-only]', async () => {
  const { reads } = stubCatalogs()
  const availabilityStatements: string[] = []
  const response = await search('media', { statements: availabilityStatements })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe(SEARCH_STREAM_TYPE)
  expect(await readGroups(response)).toMatchObject([
    { group: 'media', count: 1, items: [{ title: 'Dune', genres: ['Adventure'], held: false }] },
  ])
  expect(availabilityStatements.some((sql) => sql.includes('from "media_files"'))).toBe(true)
  expect(reads.splice(0).sort()).toEqual([
    '/v1/providers',
    '/v1/tmdb/genre/movie/list',
    '/v1/tmdb/genre/tv/list',
    '/v1/tmdb/search/multi',
  ])

  for (const [scope, upstream] of [
    ['people', ['/v1/providers', '/v1/tmdb/search/person']],
    ['music', ['/v1/search/albums']],
    ['books', ['/v1/providers', '/v1/books/search']],
  ] as const) {
    resetMetadataCloudListings()
    expect(await readGroups(await search(scope))).toMatchObject([{ group: scope, items: expect.any(Array) }])
    expect(reads.splice(0).sort()).toEqual([...upstream].sort())
  }

  resetMetadataCloudListings()
  const statements: string[] = []
  const groups = await readGroups(await search('pick', { statements }))
  expect(groups.map((line) => line.group).sort()).toEqual(['books', 'media', 'music', 'songs'])
  expect(groups.every((line) => 'items' in line)).toBe(true)
  expect(groups.find((line) => line.group === 'media')).toMatchObject({ items: [{ title: 'Dune' }] })
  const media = groups.find((line) => line.group === 'media')
  expect(media && 'items' in media && media.items[0]).not.toHaveProperty('held')
  expect(statements.some((sql) => sql.includes('from "media_files"'))).toBe(false)
  expect(reads.sort()).toEqual([
    '/v1/books/search',
    '/v1/providers',
    '/v1/search/albums',
    '/v1/search/songs',
    '/v1/tmdb/search/multi',
  ])
})

it('searches every group with shared reference reads and one composed read per music group', async () => {
  const { reads } = stubCatalogs(undefined, 20)
  const groups = await readGroups(await search('all'))
  expect(groups.map((line) => line.group).sort()).toEqual([...SEARCH_GROUPS].sort())
  expect(groups.every((line) => 'items' in line)).toBe(true)
  for (const group of ['music', 'artists', 'songs']) {
    expect(groups.find((line) => line.group === group)).toMatchObject({
      count: 20,
      degraded: true,
      items: Array(20).fill(expect.any(Object)),
    })
  }
  expect(reads.filter((path) => path.startsWith('/v1/search/')).sort()).toEqual([
    '/v1/search/albums',
    '/v1/search/artists',
    '/v1/search/songs',
  ])
  expect(reads).not.toContain('/v1/batch')
  expect(reads.filter((path) => path === '/v1/providers')).toHaveLength(1)
  for (const kind of ['movie', 'tv']) {
    expect(reads.filter((path) => path === `/v1/tmdb/genre/${kind}/list`)).toHaveLength(1)
  }
})

it.each(['request', 'stream'])('cancels outstanding upstream fetches on %s abort', async (abort) => {
  const reads = new Map<string, AbortSignal | null | undefined>()
  const paths = ['/v1/tmdb/search/multi', '/v1/tmdb/genre/movie/list', '/v1/tmdb/genre/tv/list']
  let aborted = 0
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL, init?: RequestInit) => {
      const path = new URL(input.toString()).pathname
      if (path === '/v1/providers') return Promise.resolve(Response.json({ providers: [{ id: 'tmdb' }] }))
      reads.set(path, init?.signal)
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            aborted++
            reject(init.signal?.reason)
          },
          { once: true },
        )
      })
    }),
  )
  const controller = new AbortController()
  const response = await search('media', { signal: controller.signal })
  await vi.waitFor(() => expect([...reads.keys()].sort()).toEqual(paths.sort()))
  if (abort === 'request') controller.abort()
  else await response.body?.cancel()
  for (const signal of reads.values()) expect(signal?.aborted).toBe(true)
  expect(aborted).toBe(paths.length)
  if (abort === 'request') expect(await response.arrayBuffer()).toHaveProperty('byteLength', 0)
})

it('records the longest cooldown once when multiple catalog reads are busy', async () => {
  stubCatalogs((path) => {
    if (path === '/v1/tmdb/search/multi') return new Response(null, { status: 429, headers: { 'Retry-After': '90' } })
    if (path === '/v1/tmdb/search/person') return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    if (path === '/v1/search/albums') return new Response(null, { status: 429, headers: { 'Retry-After': '180' } })
  })
  const statements: string[] = []
  const now = Date.now()
  const groups = await readGroups(await search('all', { statements }))
  expect(groups).toEqual(
    expect.arrayContaining([
      { group: 'media', failed: true },
      { group: 'people', failed: true },
      { group: 'music', failed: true },
    ]),
  )
  expect(statements.filter((sql) => sql.startsWith('insert into "site_settings"'))).toHaveLength(1)
  const row = await env.DB.prepare("select value from site_settings where key = 'metadata_busy_until'").first<{
    value: string
  }>()
  expect(Number(row?.value)).toBeGreaterThanOrEqual(now + 180_000)
})

function stubCatalogs(override?: (path: string) => Response | undefined, rowCount = 6) {
  const reads: string[] = []
  const mbid = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`
  const albums = Array.from({ length: rowCount }, (_, i) => ({
    releaseGroup: mbid(i + 1),
    title: `Album ${i}`,
    primaryType: 'album',
    secondaryTypes: [],
    firstReleaseDate: '2020',
    artists: [{ name: 'Example', mbid: mbid(999) }],
    artist: 'Example',
    imageUrl: 'https://img.test/cover.jpg',
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const path = new URL(input.toString()).pathname
      reads.push(path)
      const response = override?.(path)
      if (response) return response
      switch (path) {
        case '/v1/providers':
          return Response.json({
            providers: ['tmdb', 'musicbrainz', 'openlibrary', 'deezer'].map((id) => ({
              id,
              name: id,
              basePath: `/v1/${id}`,
            })),
          })
        case '/v1/tmdb/search/multi':
          return Response.json(tmdbSearch)
        case '/v1/tmdb/genre/movie/list':
        case '/v1/tmdb/genre/tv/list':
          return Response.json({ genres: [{ id: 12, name: 'Adventure' }] })
        case '/v1/tmdb/search/person':
          return Response.json({ results: [] })
        case '/v1/search/albums':
          return Response.json({
            items: albums,
            degraded: true,
            pagination: { page: 1, total: rowCount, totalPages: 1 },
          })
        case '/v1/search/artists':
          return Response.json({
            degraded: true,
            items: albums.map((album) => ({
              mbid: album.releaseGroup,
              name: album.title,
              imageUrl: album.imageUrl,
              type: null,
              country: null,
              disambiguation: null,
            })),
          })
        case '/v1/search/songs':
          return Response.json({
            degraded: true,
            items: albums.map((album) => ({
              recording: album.releaseGroup,
              title: album.title,
              artists: album.artists,
              imageUrl: album.imageUrl,
              length: null,
              disambiguation: null,
              album: { ...album, year: null },
            })),
          })
        case '/v1/books/search':
          return Response.json({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } })
        default:
          throw new Error(`Unexpected upstream request ${path}`)
      }
    }),
  )

  return { reads }
}

async function readGroups(response: Response) {
  const body = new TextDecoder().decode(await response.arrayBuffer())
  expect(body.endsWith('\n')).toBe(true)
  return body
    .trimEnd()
    .split('\n')
    .map((line) => searchLineSchema.parse(JSON.parse(line)))
}
