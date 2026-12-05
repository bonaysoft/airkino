import { env } from 'cloudflare:test'
import { createMediaServerCatalog } from '@server/adapters/repos/media-server-catalog'
import { app } from '@server/app'
import { createDb } from '@server/db/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

// These tests exercise what Community limits, so they run on Pro (ADR 0010).
beforeEach(seedProLicense)

afterEach(() => vi.unstubAllGlobals())

const cloudEnv = {
  AIRMETA_ORIGIN: 'https://metadata.airkino.test',
  connectorCredentialsSecret: 'api-test-connector-credentials-secret-0123456789',
}

function request(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/merge-patch+json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), {
    ...env,
    downloadResourceRefSecret: env.downloadResourceRefSecret || 'api-test-download-resource-ref-secret',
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
  it('encrypts the DaoSearch key and reads the catalogue with it from the server', async () => {
    const cookie = await signIn('admin')
    const apiKey = 'dao-test-5678'
    const saved = await request('/api/metadata/addons/daosearch', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: true, apiKey }),
    })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ keyHint: '5678', enabled: true })
    const stored = await env.DB.prepare("SELECT api_key FROM metadata_addons WHERE id = 'daosearch'").first<string>(
      'api_key',
    )
    expect(stored).toMatch(/^v1\./)
    expect(stored).not.toContain(apiKey)
    const outgoing = vi.fn(async (url, options) => {
      if (String(url) === 'https://daosearch.io/api/v1/qidian/genres') {
        expect(new Headers(options?.headers).get('Authorization')).toBe(`Bearer ${apiKey}`)
        return Response.json({ data: [{ zh: '玄幻', en: 'Fantasy' }] })
      }
      return Response.json({ providers: [] })
    })
    vi.stubGlobal('fetch', outgoing)
    const member = await signIn('user')
    expect(await (await request('/api/config', { cookie: member })).json()).toMatchObject({ novelsEnabled: true })
    const genres = await request('/api/catalog/novel-genres?platform=qidian', { cookie: member })
    expect(genres.status).toBe(200)
    expect(await genres.json()).toEqual({ available: true, items: [{ zh: '玄幻', en: 'Fantasy' }] })
    expect((await request('/api/catalog/novel-genres?platform=qidian')).status).toBe(401)
    await request('/api/metadata/addons/daosearch', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: false, apiKey: '' }),
    })
    expect(await (await request('/api/catalog/novel-genres?platform=qidian', { cookie: member })).json()).toEqual({
      available: false,
      items: [],
    })
    expect(await (await request('/api/config', { cookie: member })).json()).toMatchObject({ novelsEnabled: false })
    expect((await request('/api/catalog/novel-charts/qidian-monthly-tickets', { cookie: member })).status).toBe(503)
    expect((await request('/api/catalog/novels?q=test', { cookie: member })).status).toBe(503)
    await env.DB.prepare("DELETE FROM metadata_addons WHERE id = 'daosearch'").run()
  })

  it('keeps the extra sources and preferences, and only administrators reach them', async () => {
    const member = await signIn('user')
    expect((await request('/api/metadata/addons', { cookie: member })).status).toBe(403)

    const cookie = await signIn('admin')
    const listed = await request('/api/metadata/addons', { cookie })
    const off = { servedByAirMeta: false, keyHint: null, updatedAt: null }
    const keyed = { takesKey: true, switchable: true, available: true, requiresKey: true }
    const unserved = {
      enabled: false,
      takesKey: false,
      switchable: false,
      available: false,
      requiresKey: false,
      ...off,
    }
    expect(await listed.json()).toEqual({
      items: [
        { id: 'omdb', enabled: false, ...keyed, ...off },
        { id: 'fanart', enabled: false, ...keyed, ...off },
        { id: 'mdblist', enabled: false, ...keyed, ...off },
        {
          id: 'bangumi',
          enabled: false,
          takesKey: false,
          switchable: true,
          available: true,
          requiresKey: false,
          ...off,
        },
        // AirMeta cannot be reached here: the sources it alone serves are listed but cannot be turned on.
        { id: 'deezer', ...unserved },
        { id: 'applemusic', ...unserved },
        { id: 'kworb', ...unserved },
        {
          id: 'listenbrainz',
          enabled: true,
          takesKey: false,
          switchable: false,
          available: true,
          requiresKey: false,
          ...off,
        },
        { id: 'wikipedia', ...unserved },
        { id: 'tvmaze', ...unserved },
        { id: 'anizip', ...unserved },
        { id: 'qidian', ...unserved },
        { id: 'jjwxc', ...unserved },
        { id: 'daosearch', enabled: false, ...keyed, ...off },
        { id: 'doubanbook', ...unserved, switchable: true },
        {
          id: 'googlebooks',
          enabled: true,
          takesKey: false,
          switchable: true,
          available: true,
          requiresKey: false,
          ...off,
        },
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

    // A member's own choice comes before the instance's; clearing it goes back to the instance's.
    const own = await request('/api/me/metadata-preferences', {
      method: 'PUT',
      cookie,
      body: JSON.stringify({ language: 'zh-CN' }),
    })
    expect(await own.json()).toEqual({ language: 'zh-CN' })
    const mine = await request('/api/catalog/movies/693134?language=en-US', { cookie })
    expect(await mine.json()).toMatchObject({ title: '沙丘2', overview: '中文简介' })
    await request('/api/me/metadata-preferences', { method: 'PUT', cookie, body: JSON.stringify({ language: null }) })
    expect(await (await request('/api/me/metadata-preferences', { cookie })).json()).toEqual({ language: null })
    const instance = await request('/api/catalog/movies/693134?language=zh-CN', { cookie })
    expect(await instance.json()).toMatchObject({ title: 'Dune: Part Two' })
  })

  it('adds OMDb and MDBList scores and a fanart.tv logo to a title once they are turned on [spec: admin/metadata-addons]', async () => {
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
        if (url.hostname === 'api.mdblist.com' && url.pathname === '/imdb/movie/tt15239678') {
          return Response.json({
            title: 'Dune: Part Two',
            ratings: [
              { source: 'imdb', value: 8.5 },
              { source: 'letterboxd', value: 4.4 },
              { source: 'trakt', value: 86 },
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
    const plainExtras = await (await request('/api/catalog/movies/693134/extras', { cookie })).json()
    expect(plainExtras).toEqual({ collection: null, directorFilms: [], externalRatings: [] })

    for (const [id, apiKey] of [
      ['omdb', 'omdb-key'],
      ['fanart', 'fanart-key'],
      ['mdblist', 'mdblist-key'],
    ]) {
      const saved = await request(`/api/metadata/addons/${id}`, {
        method: 'PATCH',
        cookie,
        body: JSON.stringify({ enabled: true, apiKey }),
      })
      expect(saved.status).toBe(200)
    }
    const coreAfter = await (await request('/api/catalog/movies/693134', { cookie })).json()
    expect(coreAfter).toMatchObject({ logoUrl: null })
    expect(coreAfter).not.toHaveProperty('externalRatings')
    const enriched = await (await request('/api/catalog/movies/693134/extras', { cookie })).json()
    expect(enriched).toMatchObject({
      logoUrl: 'https://assets.fanart.tv/dune.png',
      externalRatings: [
        { source: 'imdb', value: '8.5/10' },
        { source: 'rottenTomatoes', value: '92%' },
        { source: 'metacritic', value: '79/100' },
        { source: 'letterboxd', value: '4.4/5' },
        { source: 'trakt', value: '86%' },
      ],
    })
  })

  it('lists airing series as stale after a day and the rest after the interval [spec: admin/metadata-refresh-airing]', async () => {
    const storageId = crypto.randomUUID()
    const now = Date.now()
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO storages (id, name, kind, endpoint, bucket, credentials_encrypted, is_default, created_at, updated_at)
         VALUES (?, 'Refresh', 's3', 'https://s3.test', 'media', 'encrypted', 0, ?, ?)`,
      ).bind(storageId, now, now),
      env.DB.prepare(
        `INSERT OR IGNORE INTO jf_libraries (id, name, collection_type, storage_id, created_at, updated_at)
         VALUES ('refresh-library', 'Refresh', 'tvshows', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      ).bind(storageId),
    ])
    // Two series, both last written two days ago; only the first still airs.
    const files: Record<number, string> = {}
    for (const tmdbId of [9101, 9102]) {
      const fileId = crypto.randomUUID()
      const itemId = crypto.randomUUID()
      const key = `library/${fileId}.mkv`
      files[tmdbId] = fileId
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO media_files
            (id, tmdb_id, media_type, season_number, episode_number, storage_id, object_key, file_name, size_bytes,
             quality_json, created_at, updated_at)
           VALUES (?, ?, 'series', 1, 1, ?, ?, 'e.mkv', 1, '{}', 1, 1)`,
        ).bind(fileId, tmdbId, storageId, key),
        env.DB.prepare(
          `INSERT INTO jf_media_items (id, library_id, type, title, sort_title, date_added, updated_at)
           VALUES (?, 'refresh-library', 'Episode', 'E1', 'E1', '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')`,
        ).bind(itemId),
        env.DB.prepare(
          `INSERT INTO jf_media_files
            (id, media_item_id, storage_id, remote_id, remote_path, file_name, container, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'e.mkv', 'mkv', '2026-11-30T00:00:00.000Z', '2026-11-30T00:00:00.000Z')`,
        ).bind(crypto.randomUUID(), itemId, storageId, fileId, key),
      ])
    }
    const catalog = createMediaServerCatalog(createDb(env))
    await catalog.recordSeriesAiring(9101, false, '2026-12-01T00:00:00.000Z')
    await catalog.recordSeriesAiring(9101, true, '2026-12-02T00:00:00.000Z')
    await catalog.recordSeriesAiring(9102, false, '2026-12-02T00:00:00.000Z')

    const stale = await catalog.listStaleCataloguedFiles(
      { before: '2026-11-02T00:00:00.000Z', airingBefore: '2026-12-01T00:00:00.000Z' },
      40,
    )
    const ours = (list: { id: string }[]) =>
      list.map((file) => file.id).filter((id) => Object.values(files).includes(id))
    expect(ours(stale)).toEqual([files[9101]])
    const all = await catalog.listStaleCataloguedFiles(
      { before: '2026-12-01T00:00:00.000Z', airingBefore: '2026-12-01T00:00:00.000Z' },
      40,
    )
    expect(ours(all).sort()).toEqual([files[9101], files[9102]].sort())
  })
})

describe('Admin › Metadata › Subtitles', () => {
  it('keeps the subtitle rules, sources and translation settings, for administrators only', async () => {
    const member = await signIn('user')
    expect((await request('/api/metadata/subtitles/preferences', { cookie: member })).status).toBe(403)
    expect((await request('/api/metadata/subtitles/coverage', { cookie: member })).status).toBe(403)

    const cookie = await signIn('admin')
    const defaults = await request('/api/metadata/subtitles/preferences', { cookie })
    await expect(defaults.json()).resolves.toEqual({
      primaryLanguage: 'zh-Hans',
      fallbackLanguage: 'zh-Hant',
      extraLanguage: 'en',
      preferBilingual: true,
      embeddedCounts: true,
      retryInterval: 'daily',
      retryDays: 30,
      autoSync: true,
      translation: { enabled: false, baseUrl: null, model: 'gpt-4o-mini', keyHint: null },
    })

    const refused = await request('/api/metadata/subtitles/preferences', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ translation: { enabled: true } }),
    })
    expect(refused.status).toBe(409)
    expect(
      (
        await request('/api/metadata/subtitles/preferences', {
          method: 'PATCH',
          cookie,
          body: JSON.stringify({ retryDays: 12 }),
        })
      ).status,
    ).toBe(422)

    const saved = await request('/api/metadata/subtitles/preferences', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({
        retryInterval: 'weekly',
        retryDays: 90,
        translation: { enabled: true, baseUrl: 'https://llm.airkino.test/v1', apiKey: 'sk-test-9876' },
      }),
    })
    expect(saved.status).toBe(200)
    const body = await saved.json()
    expect(body).toMatchObject({
      retryInterval: 'weekly',
      retryDays: 90,
      translation: { enabled: true, baseUrl: 'https://llm.airkino.test/v1', keyHint: '9876' },
    })
    expect(JSON.stringify(body)).not.toContain('sk-test')
    const stored = await env.DB.prepare('SELECT translation_key_encrypted AS key FROM subtitle_preferences').first<{
      key: string
    }>()
    expect(stored?.key).toBeTruthy()
    expect(stored?.key).not.toContain('sk-test')

    const sources = await request('/api/metadata/subtitles/sources', { cookie })
    expect(((await sources.json()) as { items: Array<{ id: string; enabled: boolean }> }).items).toEqual([
      expect.objectContaining({ id: 'assrt', enabled: false, configured: false }),
      expect.objectContaining({ id: 'opensubtitles', enabled: false, configured: false }),
    ])
    const noAccount = await request('/api/metadata/subtitles/sources/opensubtitles', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: true, apiKey: 'os-key' }),
    })
    expect(noAccount.status).toBe(409)
    const withAccount = await request('/api/metadata/subtitles/sources/opensubtitles', {
      method: 'PATCH',
      cookie,
      body: JSON.stringify({ enabled: true, apiKey: 'os-key', username: 'me', password: 'pw' }),
    })
    await expect(withAccount.json()).resolves.toMatchObject({ enabled: true, configured: true, username: 'me' })

    const missing = await request('/api/metadata/subtitles/missing?pageSize=5', { cookie })
    expect(missing.status).toBe(200)
    await expect(missing.json()).resolves.toMatchObject({ pagination: { page: 1, pageSize: 5 } })
    const again = await request('/api/metadata/subtitles/searches', { method: 'POST', cookie })
    expect(again.status).toBe(202)
    await expect(again.json()).resolves.toEqual({ queued: expect.any(Number) })
  })
})
