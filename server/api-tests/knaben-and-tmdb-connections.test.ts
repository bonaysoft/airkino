import { applyD1Migrations, env } from 'cloudflare:test'
import { app } from '@server/app'
import { bookWork } from '@server/test-support/composed-books'
import { DEFAULT_KNABEN_ENDPOINT } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

const LEGACY_KNABEN_ID = 'builtin-knaben'
const INDEXER_UPGRADE_SUFFIX = '_add_public_indexers.sql'
const KNABEN_OPT_IN_MIGRATION = '20261201051910_keep_builtin_knaben_on_existing_instances.sql'

afterEach(() => vi.unstubAllGlobals())

function request(path: string, init?: RequestInit & { cookie?: string; env?: Record<string, string> }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    downloadResourceRefSecret: env.downloadResourceRefSecret || 'api-test-download-resource-ref-secret',
    ...init?.env,
  })
}

async function setupAdmin(): Promise<string> {
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, 'Admin', ?, 'admin', 0, ?, ?, ?, ?, ?)`,
    ).bind(
      'admin-user',
      'admin@airkino.test',
      'https://issuer.airkino.test',
      'admin-subject',
      now,
      Date.now(),
      Date.now(),
    ),
    sessionInsert(env.DB, 'admin-user', token),
  ])
  return await sessionCookie(token)
}

describe('Knaben indexer and TMDB dual-connection configuration', () => {
  it('starts with no indexers and uses Knaben once an administrator adds it [spec: admin/knaben-opt-in]', async () => {
    const cookie = await setupAdmin()
    const directEndpoint = 'https://knaben.mirror.test/v1'

    const listed = await request('/api/indexers', { cookie })
    expect(listed.status).toBe(200)
    expect(await listed.json()).toEqual({ items: [] })

    // 2. Searching reaches no upstream and reports that no indexer is enabled.
    const untouched = vi.fn(async () => Response.json({ hits: [] }))
    vi.stubGlobal('fetch', untouched)
    const notConfigured = await request('/api/torrents?q=Dune+Part+Two', { cookie })
    expect(notConfigured.status).toBe(503)
    expect(await notConfigured.json()).toMatchObject({ code: 'INDEXER_NOT_CONFIGURED' })
    expect(untouched).not.toHaveBeenCalled()

    expect(await (await request('/api/indexers', { cookie })).json()).toEqual({ items: [] })

    const created = await request('/api/indexers', {
      method: 'POST',
      cookie,
      body: JSON.stringify({ kind: 'knaben', endpoint: directEndpoint, enabled: true, credentials: {}, options: {} }),
    })
    expect(created.status).toBe(201)
    const knaben = (await created.json()) as { id: string }
    expect(knaben).toMatchObject({ kind: 'knaben', enabled: true, endpoint: directEndpoint, builtIn: false })

    // 4. Searches are now served by Knaben at that address.
    const knabenFetch = vi.fn(async (input: string | URL) => {
      expect(input.toString()).toBe(directEndpoint)
      return Response.json({
        hits: [
          {
            id: 'knaben-hit-1',
            title: 'Dune.Part.Two.2024.1080p.WEB-DL',
            hash: 'abcdef1234567890abcdef1234567890abcdef12',
            bytes: 8_500_000_000,
            seeders: 88,
            peers: 12,
            tracker: '1337x',
          },
        ],
      })
    })
    vi.stubGlobal('fetch', knabenFetch)
    const knabenSearch = await request('/api/torrents?q=Dune+Part+Two&view=full', { cookie })
    expect(knabenSearch.status).toBe(200)
    expect(await knabenSearch.json()).toMatchObject({
      items: [expect.objectContaining({ title: 'Dune.Part.Two.2024.1080p.WEB-DL', indexer: 'Knaben (1337x)' })],
    })
    expect(knabenFetch).toHaveBeenCalledTimes(1)

    // Pro permits a second indexer to handle searches when Knaben rate-limits.
    await seedProLicense()
    const createdProwlarr = await request('/api/indexers', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'My Prowlarr',
        kind: 'prowlarr',
        endpoint: 'https://prowlarr.test',
        credentials: { apiKey: 'prowlarr-secret' },
        options: {},
        enabled: true,
      }),
    })
    expect(createdProwlarr.status).toBe(201)

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (input.toString() === directEndpoint) return new Response(null, { status: 429 })
        return Response.json([
          {
            guid: 'prowlarr-hit-2',
            title: 'Dune.2021.1080p.BluRay',
            magnetUrl: 'magnet:?xt=urn:btih:2222222222222222222222222222222222222222',
            indexer: 'PrivateTracker',
            seeders: 50,
          },
        ])
      }),
    )
    const degradedSearch = await request('/api/torrents?q=Dune+BluRay&view=full', { cookie })
    expect(degradedSearch.status).toBe(200)
    expect(await degradedSearch.json()).toMatchObject({
      items: [expect.objectContaining({ title: 'Dune.2021.1080p.BluRay', indexer: 'PrivateTracker' })],
    })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toMatchObject({
      event: 'indexer.search.failed',
      indexerId: knaben.id,
      indexerKind: 'knaben',
      degraded: true,
    })
    warn.mockRestore()

    const deleted = await request(`/api/indexers/${knaben.id}`, { method: 'DELETE', cookie })
    expect(deleted.status).toBe(204)
    const prowlarrOnlyFetch = vi.fn(async (input: string | URL) => {
      expect(input.toString()).toContain('https://prowlarr.test/api/v1/search')
      return Response.json([])
    })
    vi.stubGlobal('fetch', prowlarrOnlyFetch)
    expect((await request('/api/torrents?q=Dune+2021', { cookie })).status).toBe(200)
    expect(prowlarrOnlyFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps configured legacy indexers and removes the untouched disabled placeholder [spec: admin/knaben-opt-in]', async () => {
    const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
    const migrations = env.TEST_MIGRATIONS
    const optIn = migrations.findIndex((migration) => migration.name === KNABEN_OPT_IN_MIGRATION)
    expect(optIn).toBeGreaterThan(0)
    await applyD1Migrations(db, migrations.slice(0, optIn))
    await db
      .prepare(
        `INSERT INTO users (id, name, role, disabled, issuer, subject, created_at, updated_at) VALUES ('existing-admin', 'Admin', 'admin', 0, 'https://issuer.test', 'existing-admin', 1, 1)`,
      )
      .run()

    // Up to the migration that reshapes indexers (ADR 0024), whose columns this reads by their old names.
    await applyD1Migrations(db, migrations.slice(optIn, acquisitionTables(migrations)))

    const row = await db
      .prepare('SELECT kind, endpoint, enabled FROM indexers WHERE id = ?')
      .bind(LEGACY_KNABEN_ID)
      .first()
    expect(row).toEqual({ kind: 'knaben', endpoint: DEFAULT_KNABEN_ENDPOINT, enabled: 1 })

    const retire = migrations.find((migration) => migration.name.endsWith(INDEXER_UPGRADE_SUFFIX))
    if (!retire) throw new Error('Missing Knaben retirement migration')
    const applyRetirement = () => db.batch(retire.queries.map((query) => db.prepare(query)))

    await db
      .prepare("UPDATE indexers SET enabled = 0, endpoint = 'https://knaben.mirror.test/v1' WHERE id = ?")
      .bind(LEGACY_KNABEN_ID)
      .run()
    await applyRetirement()
    expect(
      await db.prepare('SELECT endpoint, enabled FROM indexers WHERE id = ?').bind(LEGACY_KNABEN_ID).first(),
    ).toEqual({ endpoint: 'https://knaben.mirror.test/v1', enabled: 0 })

    await db
      .prepare("UPDATE indexers SET endpoint = ?, description = 'Built-in Knaben public torrent search' WHERE id = ?")
      .bind(DEFAULT_KNABEN_ENDPOINT, LEGACY_KNABEN_ID)
      .run()
    await applyRetirement()
    expect(await db.prepare('SELECT id FROM indexers WHERE id = ?').bind(LEGACY_KNABEN_ID).first()).toBeNull()
  })

  it('returns downloadable search results and health for the three public sources [spec: indexing/public-sources]', async () => {
    const cookie = await setupAdmin()
    await seedProLicense()
    const hash = {
      yts: 'a'.repeat(40),
      torrentscsv: 'b'.repeat(40),
      subsplease: 'c'.repeat(40),
    }
    const calls: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input)
        calls.push(url)
        if (url.hostname === 'yts.test') {
          return Response.json({
            status: 'ok',
            data: {
              movies: [
                {
                  title: 'A Film',
                  year: 2025,
                  imdb_code: 'tt1234567',
                  torrents: [{ hash: hash.yts, quality: '1080p', type: 'web', seeds: 12, size_bytes: 800000 }],
                },
              ],
            },
          })
        }
        if (url.hostname === 'csv.test') {
          return Response.json({
            torrents: [{ name: 'A Film 2025', infohash: hash.torrentscsv, seeders: 3, size_bytes: 900000 }],
          })
        }
        return Response.json({
          'An Anime - 01': {
            release_date: 'Wed, 23 Sep 2026 21:23:36 +0000',
            downloads: [{ res: '1080', magnet: `magnet:?xt=urn:btih:${hash.subsplease}&xl=700000` }],
          },
        })
      }),
    )

    const configured = [
      ['yts', 'https://yts.test', '/api/v2/list_movies.json', 'query_term'],
      ['torrentscsv', 'https://csv.test', '/service/search', 'q'],
      ['subsplease', 'https://subs.test', '/api/', 's'],
    ] as const
    for (const [kind, endpoint] of configured) {
      const added = await request('/api/indexers', {
        method: 'POST',
        cookie,
        body: JSON.stringify({ kind, endpoint, enabled: true, credentials: {}, options: {} }),
      })
      expect(added.status).toBe(201)
      const item = (await added.json()) as { id: string; kind: string }
      expect(item.kind).toBe(kind)
      const health = await request(`/api/indexers/${item.id}/health`, { cookie })
      expect(await health.json()).toMatchObject({ status: 'online' })
    }
    calls.length = 0

    const result = await request('/api/torrents?q=query&view=full', { cookie })
    expect(result.status).toBe(200)
    const { items } = (await result.json()) as { items: Array<{ id: string; indexer: string }> }
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ indexer: 'YTS', sourceType: 'magnet', imdbId: 1234567, seeders: 12 }),
        expect.objectContaining({ indexer: 'TorrentsCSV', sourceType: 'magnet', size: 900000 }),
        expect.objectContaining({ indexer: 'SubsPlease', sourceType: 'magnet', size: 700000, seeders: null }),
      ]),
    )
    for (const [, endpoint, path, queryParam] of configured) {
      const url = calls.find((call) => call.origin === endpoint)
      expect(url?.pathname).toBe(path)
      expect(url?.searchParams.get(queryParam)).toBe('query')
    }
    expect(items).toHaveLength(3)
    for (const item of items) {
      const release = await request(`/api/torrents/${item.id}`, { cookie })
      expect(await release.json()).toMatchObject({ resourceRef: expect.any(String) })
    }
  })

  it('preserves indexer preferences and checks across the database upgrade [spec: indexing/expand-indexer-types]', async () => {
    const db = (env as typeof env & { MIGRATION_DB: D1Database }).MIGRATION_DB
    const migrations = env.TEST_MIGRATIONS
    const expand = migrations.findIndex((migration) => migration.name.endsWith(INDEXER_UPGRADE_SUFFIX))
    expect(expand).toBeGreaterThan(0)
    await applyD1Migrations(db, migrations.slice(0, expand))
    await db.batch([
      db.prepare(
        `INSERT INTO indexers (id, kind, endpoint, created_at, updated_at)
         VALUES ('existing-indexer', 'torznab', 'https://indexer.test', '2026-01-01', '2026-01-01')`,
      ),
      db.prepare(
        `INSERT INTO indexer_preferences (indexer_id, priority, media_kinds_json)
         VALUES ('existing-indexer', 4, '["music"]')`,
      ),
      db.prepare(
        `INSERT INTO indexer_checks (id, indexer_id, kind, checked_at, ok, latency_ms)
         VALUES ('existing-check', 'existing-indexer', 'probe', 1, 1, 42)`,
      ),
    ])

    await applyD1Migrations(db, migrations.slice(expand, acquisitionTables(migrations)))
    const preserved = await db
      .prepare(
        `SELECT i.kind, i.endpoint, p.priority, p.media_kinds_json, c.latency_ms
         FROM indexers i
         JOIN indexer_preferences p ON p.indexer_id = i.id
         JOIN indexer_checks c ON c.indexer_id = i.id
         WHERE i.id = 'existing-indexer'`,
      )
      .first()
    expect(preserved).toEqual({
      kind: 'torznab',
      endpoint: 'https://indexer.test',
      priority: 4,
      media_kinds_json: '["music"]',
      latency_ms: 42,
    })
  })

  it('reports TMDB connections in /api/config and sends direct requests to TMDB [spec: admin/tmdb-connections]', async () => {
    const cookie = await setupAdmin()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    )

    // 1. Default runtime config reports proxy connection and unavailable while AirMeta cannot be reached.
    const initialConfig = await request('/api/config', { cookie })
    expect(initialConfig.status).toBe(200)
    expect(initialConfig.headers.get('cache-control')).toBe('private, no-store')
    expect(await initialConfig.json()).toEqual({
      tmdb: {
        connection: 'proxy',
        proxyAvailable: false,
        configured: false,
        language: 'en-US',
      },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
    })

    // 2. Create a TMDB source in proxy connection: health probe reports offline while AirMeta cannot be reached.
    const createdProxy = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'Official Proxy TMDB',
        kind: 'tmdb',
        connection: 'proxy',
        credentials: {},
        options: { language: 'en-US' },
        enabled: true,
      }),
    })
    expect(createdProxy.status).toBe(201)
    const proxyItem = (await createdProxy.json()) as { id: string; connection: string }
    expect(proxyItem.connection).toBe('proxy')

    const proxyHealth = await request(`/api/media-sources/${proxyItem.id}/health`, { cookie })
    expect(proxyHealth.status).toBe(200)
    expect(await proxyHealth.json()).toMatchObject({ status: 'offline' })

    // 3. Switch the TMDB source to direct connection with a user-provided API key.
    const switchedDirect = await request(`/api/media-sources/${proxyItem.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({
        connection: 'direct',
        credentials: { apiKey: 'direct-tmdb-token' },
      }),
    })
    expect(switchedDirect.status).toBe(200)
    expect(await switchedDirect.json()).toMatchObject({ id: proxyItem.id, connection: 'direct' })

    const directConfig = await request('/api/config', { cookie })
    expect(directConfig.status).toBe(200)
    expect(await directConfig.json()).toEqual({
      tmdb: {
        connection: 'direct',
        proxyAvailable: false,
        configured: true,
        language: 'en-US',
      },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
    })

    // 4. Catalog search in direct connection calls api.themoviedb.org/3 with Bearer token.
    const tmdbFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      expect(url.startsWith('https://api.themoviedb.org/3/')).toBe(true)
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer direct-tmdb-token')
      if (url.includes('/genre/')) return Response.json({ genres: [{ id: 878, name: 'Sci-Fi' }] })
      return Response.json({
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 438631,
            media_type: 'movie',
            title: 'Dune',
            original_title: 'Dune',
            release_date: '2021-09-15',
            genre_ids: [878],
          },
        ],
      })
    })
    vi.stubGlobal('fetch', tmdbFetch)

    const search = await request('/api/catalog/movies?q=Dune', { cookie })
    expect(search.status).toBe(200)
    expect(await search.json()).toMatchObject({
      items: [expect.objectContaining({ id: 438631, title: 'Dune' })],
    })
  })

  it('omits legacy mode from stored media source options on create and update', async () => {
    const cookie = await setupAdmin()
    const created = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'musicbrainz',
        connection: 'direct',
        credentials: {},
        options: { mode: 'managed', language: 'en-US' },
        enabled: true,
      }),
    })
    expect(created.status).toBe(201)
    const { id } = await created.json<{ id: string }>()
    const stored = async () => {
      const row = await env.DB.prepare('SELECT connection, options FROM metadata_sources WHERE id = ?')
        .bind(id)
        .first<{ connection: string; options: string }>()
      return { connection: row?.connection, ...JSON.parse(row?.options ?? '{}') }
    }
    expect(await stored()).toEqual({ connection: 'direct', language: 'en-US' })

    const updated = await request(`/api/media-sources/${id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ options: { mode: 'custom', language: 'fr-FR' } }),
    })
    expect(updated.status).toBe(200)
    expect(await stored()).toEqual({ connection: 'direct', language: 'fr-FR' })
  })

  it('reads TMDB through the cloud mirror when the proxy connection is chosen, and only offers it for listed providers [spec: admin/metadata-source-connections]', async () => {
    const cookie = await setupAdmin()
    const cloudEnv = { AIRMETA_ORIGIN: 'https://metadata-tmdb.airkino.test' }
    const upstream: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(input.toString())
        upstream.push(url.href)
        expect(new Headers(init?.headers).get('Authorization')).toBeNull()
        if (url.pathname === '/v1/providers') {
          return Response.json({ providers: [{ id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' }] })
        }
        if (url.pathname.startsWith('/v1/tmdb/genre/')) return Response.json({ genres: [] })
        if (url.pathname === '/v1/tmdb/search/movie') {
          return Response.json({
            page: 1,
            total_pages: 1,
            total_results: 1,
            results: [{ id: 603, media_type: 'movie', title: 'The Matrix', release_date: '1999-03-30' }],
          })
        }
        if (url.pathname === '/v1/tmdb/movie/603') {
          return Response.json({
            id: 603,
            title: 'The Matrix',
            original_title: 'The Matrix',
            release_date: '1999-03-30',
          })
        }
        return new Response('unexpected', { status: 404 })
      }),
    )

    // The cloud lists TMDB but not MusicBrainz, so only TMDB offers the proxy connection.
    const config = await request('/api/config', { cookie, env: cloudEnv })
    expect(await config.json()).toEqual({
      tmdb: { connection: 'proxy', proxyAvailable: true, configured: true, language: 'en-US' },
      musicbrainz: { connection: 'direct', proxyAvailable: false, configured: true },
      openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
    })

    const created = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      env: cloudEnv,
      body: JSON.stringify({ kind: 'tmdb', connection: 'proxy', credentials: {}, options: {}, enabled: true }),
    })
    expect(created.status).toBe(201)

    const search = await request('/api/catalog/movies?q=Matrix', { cookie, env: cloudEnv })
    expect(search.status).toBe(200)
    expect(await search.json()).toMatchObject({ items: [expect.objectContaining({ id: 603, title: 'The Matrix' })] })
    const detail = await request('/api/catalog/movies/603', { cookie, env: cloudEnv })
    expect(detail.status).toBe(200)
    const tmdbReads = upstream.filter((url) => !url.endsWith('/v1/providers'))
    expect(tmdbReads.length).toBeGreaterThan(0)
    for (const url of tmdbReads) expect(url).toMatch(/^https:\/\/metadata-tmdb\.airkino\.test\/v1\/tmdb\//)
    expect(tmdbReads.some((url) => url.includes('language=en-US'))).toBe(true)
  })

  it('uses composed music search with either MusicBrainz connection [spec: admin/metadata-source-connections]', async () => {
    const cookie = await setupAdmin()
    const cloudEnv = { AIRMETA_ORIGIN: 'https://metadata-music.airkino.test' }
    const releaseGroup = 'f5093c06-23e3-404f-aeaa-40f72885ee3a'
    const upstream: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString())
        upstream.push(url)
        if (url.pathname === '/v1/providers') {
          return Response.json({
            providers: ['tmdb', 'musicbrainz', 'deezer'].map((id) => ({
              id,
              basePath: `/v1/${id}`,
            })),
          })
        }
        if (['/v1/search/artists', '/v1/search/songs'].includes(url.pathname)) {
          return Response.json({ items: [], degraded: false })
        }
        if (url.pathname === '/v1/search/albums') {
          return Response.json({
            items: [
              {
                releaseGroup,
                title: 'Kind of Blue',
                artist: 'Miles Davis',
                artists: [],
                firstReleaseDate: '1959',
                thumbnailUrl: 'https://img.test/cover.jpg',
              },
            ],
            pagination: { page: 1, total: 1, totalPages: 1 },
            degraded: true,
          })
        }
        return new Response('not found', { status: 404 })
      }),
    )

    const config = await request('/api/config', { cookie, env: cloudEnv })
    expect(await config.json()).toMatchObject({ musicbrainz: { connection: 'proxy', proxyAvailable: true } })

    const created = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      env: cloudEnv,
      body: JSON.stringify({ kind: 'musicbrainz', connection: 'proxy', credentials: {}, options: {}, enabled: true }),
    })
    expect(created.status).toBe(201)
    const source = (await created.json()) as { id: string; kind: string; connection: string }
    expect(source).toMatchObject({ kind: 'musicbrainz', connection: 'proxy' })

    const proxy = await request('/api/catalog/albums?q=Kind%20of%20Blue', { cookie, env: cloudEnv })
    expect(proxy.status).toBe(200)
    expect(await proxy.json()).toMatchObject({ degraded: true })
    const proxyReads = upstream.filter((url) => url.pathname !== '/v1/providers')
    expect(proxyReads.map((url) => url.origin)).toEqual(proxyReads.map(() => 'https://metadata-music.airkino.test'))
    expect(proxyReads.map((url) => url.pathname)).toEqual(['/v1/search/albums'])

    const switched = await request(`/api/media-sources/${source.id}`, {
      method: 'PATCH',
      cookie,
      env: cloudEnv,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ connection: 'direct' }),
    })
    expect(switched.status).toBe(200)
    upstream.length = 0
    for (const group of ['albums', 'artists', 'songs']) {
      const own = await request(`/api/catalog/${group}?q=Kind%20of%20Blue`, { cookie, env: cloudEnv })
      expect(own.status).toBe(200)
      expect(await own.json()).toMatchObject({ items: expect.any(Array) })
    }
    expect(upstream.map((url) => `${url.hostname}${url.pathname}`)).toEqual([
      'metadata-music.airkino.test/v1/search/albums',
      'metadata-music.airkino.test/v1/search/artists',
      'metadata-music.airkino.test/v1/search/songs',
    ])
  })

  it('reads Open Library through AirMeta by default once AirMeta lists it [spec: admin/metadata-source-connections]', async () => {
    const cookie = await setupAdmin()
    const cloudEnv = { AIRMETA_ORIGIN: 'https://metadata-books.airkino.test' }
    const upstream: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(input.toString())
        upstream.push(url)
        if (url.pathname === '/v1/providers') {
          return Response.json({ providers: ['openlibrary'].map((id) => ({ id, basePath: `/v1/${id}` })) })
        }
        const work = bookWork({ work: 'OL45804W', requestedId: 'OL45804W', title: 'Fantastic Mr Fox', authors: [] })
        if (url.pathname === '/v1/books/search') {
          return Response.json({ items: [work], pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 } })
        }
        if (url.pathname === '/v1/books/works/OL45804W') return Response.json(work)
        return new Response('not found', { status: 404 })
      }),
    )

    const config = await request('/api/config', { cookie, env: cloudEnv })
    expect(await config.json()).toMatchObject({ openlibrary: { connection: 'proxy', proxyAvailable: true } })

    const search = await request('/api/catalog/books?q=fantastic%20mr%20fox', { cookie, env: cloudEnv })
    expect(search.status).toBe(200)
    const book = await request('/api/catalog/books/openlibrary%3Awork%3AOL45804W', { cookie, env: cloudEnv })
    expect(book.status).toBe(200)

    const reads = upstream.filter((url) => url.pathname !== '/v1/providers')
    expect(reads.map((url) => url.origin)).toEqual(reads.map(() => 'https://metadata-books.airkino.test'))
    expect(reads.map((url) => url.pathname)).toEqual(['/v1/books/search', '/v1/books/works/OL45804W'])
  })
})

/** Where the migration that folds indexer preferences into indexers (ADR 0024) starts. */
function acquisitionTables(migrations: typeof env.TEST_MIGRATIONS): number {
  const index = migrations.findIndex((migration) => migration.name.endsWith('_acquisition_tables.sql'))
  if (index < 0) throw new Error('Missing the acquisition tables migration')
  return index
}
