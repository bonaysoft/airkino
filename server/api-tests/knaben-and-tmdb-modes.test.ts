import { applyD1Migrations, env } from 'cloudflare:test'
import { app } from '@server/app'
import { hashSecret } from '@server/usecases/identity'
import { BUILTIN_KNABEN_INDEXER_ID, DEFAULT_KNABEN_ENDPOINT } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'

const KNABEN_OPT_IN_MIGRATION = '20261201051910_keep_builtin_knaben_on_existing_instances.sql'

afterEach(() => vi.unstubAllGlobals())

function request(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    DOWNLOAD_RESOURCE_REF_SECRET: env.DOWNLOAD_RESOURCE_REF_SECRET || 'api-test-download-resource-ref-secret',
  })
}

async function setupAdmin(): Promise<string> {
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, oidc_email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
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
    env.DB.prepare(
      `INSERT INTO application_sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, 'admin-user', ?, ?, ?)`,
    ).bind(crypto.randomUUID(), await hashSecret(token), new Date(Date.now() + 3_600_000).toISOString(), now, now),
  ])
  return `__Host-airkino_session=${token}`
}

describe('built-in Knaben indexer and TMDB dual-mode configuration', () => {
  it('starts with no enabled indexer and serves searches through Knaben once an administrator enables it [spec: admin/builtin-knaben-opt-in]', async () => {
    const cookie = await setupAdmin()
    const customEndpoint = 'https://knaben.mirror.test/v1'

    // 1. A new instance lists the built-in Knaben adapter, disabled.
    const listed = await request('/api/indexers', { cookie })
    expect(listed.status).toBe(200)
    const { items } = (await listed.json()) as {
      items: Array<{ id: string; kind: string; endpoint: string; enabled: boolean; builtIn: boolean }>
    }
    expect(items).toEqual([
      expect.objectContaining({
        id: BUILTIN_KNABEN_INDEXER_ID,
        kind: 'knaben',
        endpoint: DEFAULT_KNABEN_ENDPOINT,
        enabled: false,
        builtIn: true,
      }),
    ])

    // 2. Searching reaches no upstream and reports that no indexer is enabled.
    const untouched = vi.fn(async () => Response.json({ hits: [] }))
    vi.stubGlobal('fetch', untouched)
    const notConfigured = await request('/api/torrents?q=Dune+Part+Two', { cookie })
    expect(notConfigured.status).toBe(503)
    expect(await notConfigured.json()).toMatchObject({ code: 'INDEXER_NOT_CONFIGURED' })
    expect(untouched).not.toHaveBeenCalled()

    // 3. The administrator enables Knaben and points it at a custom base URL.
    const enabled = await request(`/api/indexers/${BUILTIN_KNABEN_INDEXER_ID}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: true, endpoint: customEndpoint }),
    })
    expect(enabled.status).toBe(200)
    expect(await enabled.json()).toMatchObject({
      id: BUILTIN_KNABEN_INDEXER_ID,
      enabled: true,
      endpoint: customEndpoint,
    })

    // 4. Searches are now served by Knaben at that address.
    const knabenFetch = vi.fn(async (input: string | URL) => {
      expect(input.toString()).toBe(customEndpoint)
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

    // 5. Built-in Knaben cannot be deleted, only disabled.
    const deleteAttempt = await request(`/api/indexers/${BUILTIN_KNABEN_INDEXER_ID}`, { method: 'DELETE', cookie })
    expect(deleteAttempt.status).toBe(409)

    // 6. Alongside Prowlarr, a rate-limited Knaben degrades gracefully without blocking Prowlarr.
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
        if (input.toString() === customEndpoint) return new Response(null, { status: 429 })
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
      indexerId: BUILTIN_KNABEN_INDEXER_ID,
      indexerKind: 'knaben',
      degraded: true,
    })
    warn.mockRestore()

    // 7. Disabling Knaben leaves Prowlarr serving searches on its own.
    const disabled = await request(`/api/indexers/${BUILTIN_KNABEN_INDEXER_ID}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ enabled: false }),
    })
    expect(disabled.status).toBe(200)
    expect(await disabled.json()).toMatchObject({ id: BUILTIN_KNABEN_INDEXER_ID, enabled: false })
    const prowlarrOnlyFetch = vi.fn(async (input: string | URL) => {
      expect(input.toString()).toContain('https://prowlarr.test/api/v1/search')
      return Response.json([])
    })
    vi.stubGlobal('fetch', prowlarrOnlyFetch)
    expect((await request('/api/torrents?q=Dune+2021', { cookie })).status).toBe(200)
    expect(prowlarrOnlyFetch).toHaveBeenCalledTimes(1)
  })

  it('keeps Knaben searching on an instance that already had users before the opt-in migration [spec: admin/builtin-knaben-opt-in]', async () => {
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

    await applyD1Migrations(db, migrations.slice(optIn))

    const row = await db
      .prepare('SELECT kind, endpoint, enabled FROM indexers WHERE id = ?')
      .bind(BUILTIN_KNABEN_INDEXER_ID)
      .first()
    expect(row).toEqual({ kind: 'knaben', endpoint: DEFAULT_KNABEN_ENDPOINT, enabled: 1 })

    // A row the administrator already configured is left exactly as it was.
    await db
      .prepare(`UPDATE indexers SET enabled = 0, endpoint = 'https://knaben.mirror.test/v1' WHERE id = ?`)
      .bind(BUILTIN_KNABEN_INDEXER_ID)
      .run()
    await db.batch(migrations[optIn].queries.map((query) => db.prepare(query)))
    expect(
      await db.prepare('SELECT endpoint, enabled FROM indexers WHERE id = ?').bind(BUILTIN_KNABEN_INDEXER_ID).first(),
    ).toEqual({ endpoint: 'https://knaben.mirror.test/v1', enabled: 0 })
  })

  it('exposes TMDB managed/custom dual mode via /api/config and connects custom mode directly to TMDB [spec: admin/tmdb-dual-mode]', async () => {
    const cookie = await setupAdmin()

    // 1. Default runtime config reports managed mode and unavailable when airkino-cloud endpoint is unset.
    const initialConfig = await request('/api/config', { cookie })
    expect(initialConfig.status).toBe(200)
    expect(initialConfig.headers.get('cache-control')).toBe('private, no-store')
    expect(await initialConfig.json()).toEqual({
      tmdb: {
        mode: 'managed',
        managedAvailable: false,
        configured: false,
        language: 'zh-CN',
      },
    })

    // 2. Create a TMDB source in managed mode: health probe reports offline since airkino-cloud is not configured yet.
    const createdManaged = await request('/api/media-sources', {
      method: 'POST',
      cookie,
      body: JSON.stringify({
        description: 'Official Managed TMDB',
        kind: 'tmdb',
        mode: 'managed',
        credentials: {},
        options: { language: 'en-US' },
        enabled: true,
      }),
    })
    expect(createdManaged.status).toBe(201)
    const managedItem = (await createdManaged.json()) as { id: string; mode: string }
    expect(managedItem.mode).toBe('managed')

    const managedHealth = await request(`/api/media-sources/${managedItem.id}/health`, { cookie })
    expect(managedHealth.status).toBe(200)
    expect(await managedHealth.json()).toMatchObject({
      status: 'offline',
      message: 'Managed TMDB endpoint is not configured.',
    })

    // 3. Switch the TMDB source to custom mode with a user-provided API key.
    const switchedCustom = await request(`/api/media-sources/${managedItem.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({
        mode: 'custom',
        credentials: { apiKey: 'custom-tmdb-token' },
      }),
    })
    expect(switchedCustom.status).toBe(200)
    expect(await switchedCustom.json()).toMatchObject({ id: managedItem.id, mode: 'custom' })

    const customConfig = await request('/api/config', { cookie })
    expect(customConfig.status).toBe(200)
    expect(await customConfig.json()).toEqual({
      tmdb: {
        mode: 'custom',
        managedAvailable: false,
        configured: true,
        language: 'en-US',
      },
    })

    // 4. Catalog search in custom mode calls api.themoviedb.org/3 with Bearer token.
    const tmdbFetch = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      expect(url.startsWith('https://api.themoviedb.org/3/')).toBe(true)
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer custom-tmdb-token')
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
})
