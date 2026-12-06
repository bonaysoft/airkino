import { env } from 'cloudflare:test'
import { app } from '@server/app'
import type { Env } from '@server/env'
import worker from '@server/worker'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'
import { addTmdbSource } from './tmdb-source'

// These tests follow several lists, which Community allows only once, so they run on Pro (ADR 0010).
beforeEach(seedProLicense)

type Session = { userId: string; cookie: string }

const sent: Array<Record<string, unknown>> = []
const testEnv = {
  ...env,
  settings: { ...env.settings, trakt: { clientId: 'trakt-client', clientSecret: 'trakt-secret' } },
  MEDIA_DOWNLOAD_DISPATCH: {
    send: async (message: Record<string, unknown>) => {
      sent.push(message)
    },
  },
} as unknown as Env

function api(path: string, session: Session, init: RequestInit = {}, runEnv: Env = testEnv) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers }), runEnv)
}

async function signIn(name: string, role: 'user' | 'admin'): Promise<Session> {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users (id, name, role, disabled, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
    ).bind(userId, name, role, Date.now(), Date.now()),
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
}

/** Runs the queued messages for jobs of one kind through the Worker's queue handler. */
async function drain(kind: string) {
  const ofKind = async (message: (typeof sent)[number]) =>
    message.type === 'job' &&
    (await env.DB.prepare('SELECT kind FROM jobs WHERE id = ?').bind(message.jobId).first('kind')) === kind
  const matches = await Promise.all(sent.map(ofKind))
  const messages = sent.filter((_, index) => matches[index])
  sent.splice(0, sent.length, ...sent.filter((_, index) => !matches[index]))
  for (const body of messages) {
    await worker.queue(
      { messages: [{ body, ack: vi.fn(), retry: vi.fn() }] } as unknown as MessageBatch<never>,
      testEnv as never,
    )
  }
  return messages.length
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
}

/** The TMDB films read, by id, once per read. */
const filmReads: string[] = []

/** Trakt, MDBList and TMDB as the sync reads them. */
function upstream() {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    if (url.hostname === 'api.trakt.tv') {
      if (url.pathname === '/oauth/device/code')
        return json({
          device_code: 'device-code-secret',
          user_code: 'AIRKINO1',
          verification_url: 'https://trakt.tv/activate',
          expires_in: 600,
          interval: 5,
        })
      if (url.pathname === '/oauth/device/token')
        return json({ access_token: 'trakt-access-token', refresh_token: 'trakt-refresh-token', expires_in: 86400 })
      if (request.headers.get('authorization') !== 'Bearer trakt-access-token')
        return new Response(null, { status: 401 })
      if (url.pathname === '/users/settings') return json({ user: { username: 'saltbo', name: 'Saltbo' } })
      if (url.pathname === '/sync/watchlist/movies')
        return json([{ listed_at: '2026-11-01T00:00:00.000Z', movie: { ids: { tmdb: 9101 } } }])
      if (url.pathname === '/sync/watchlist/shows')
        return json([{ listed_at: '2026-11-02T00:00:00.000Z', show: { ids: { tmdb: 9102 } } }])
      if (url.pathname === '/sync/watched/movies')
        return json([{ last_watched_at: '2026-10-01T00:00:00.000Z', movie: { ids: { tmdb: 9103 } } }])
      if (url.pathname === '/sync/watched/shows') return json([])
      if (url.pathname === '/users/me/lists') return json([])
    }
    if (url.hostname === 'mdblist.com') {
      if (url.pathname.endsWith('/json'))
        return json([
          { id: 9201, mediatype: 'movie' },
          { id: 9202, mediatype: 'movie' },
        ])
      return new Response('<meta property="og:title" content="Best of the 2020s, a list by Someone">')
    }
    if (url.hostname === 'api.themoviedb.org') {
      if (url.pathname.includes('/genre/')) return json({ genres: [] })
      const movie = url.pathname.match(/^\/3\/movie\/(\d+)$/)
      if (movie) {
        filmReads.push(movie[1] as string)
        // TMDB answers the release dates the read appends, an empty list included.
        return json({
          id: Number(movie[1]),
          title: `Film ${movie[1]}`,
          release_date: '2026-03-01',
          release_dates: { results: [] },
        })
      }
      const season = url.pathname.match(/^\/3\/tv\/(\d+)\/season\/(\d+)$/)
      if (season) return json({ id: 1, season_number: Number(season[2]), name: 'Season', episodes: [] })
      const series = url.pathname.match(/^\/3\/tv\/(\d+)$/)
      if (series) return json({ id: Number(series[1]), name: `Series ${series[1]}`, first_air_date: '2026-03-01' })
    }
    return new Response(null, { status: 404 })
  }
}

async function libraryStates(session: Session) {
  const response = await api('/api/library/states', session)
  const body = (await response.json()) as {
    items: Array<{ mediaKey: string; savedAt: string | null; watchedAt: string | null }>
  }
  return new Map(body.items.map((item) => [item.mediaKey, item]))
}

async function requestedKeys(session: Session) {
  const response = await api('/api/requests?pageSize=50', session)
  return ((await response.json()) as { items: Array<{ mediaKey: string }> }).items.map((item) => item.mediaKey).sort()
}

describe('imports', () => {
  let admin: Session
  let member: Session

  beforeEach(async () => {
    sent.length = 0
    filmReads.length = 0
    vi.stubGlobal('fetch', upstream())
    await addTmdbSource()
    admin = await signIn('Admin', 'admin')
    member = await signIn('Member', 'user')
    // The Trakt app as an administrator saves it in Admin › Instance, for the queue's requests.
    const saved = await api('/api/instance-settings', admin, {
      method: 'PATCH',
      headers: { 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify({ trakt: { clientId: 'trakt-client', clientSecret: 'trakt-secret' } }),
    })
    expect(saved.status).toBe(200)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('pauses a Douban sync on an AirMeta 429 and resumes the same job without repeating a match', async () => {
    const airMeta = 'https://airmeta.airkino.test'
    await env.DB.prepare(`UPDATE metadata_sources SET connection = 'proxy' WHERE provider = 'tmdb'`).run()
    const films = new Map([
      ['First Film', 9301],
      ['Second Film', 9302],
      ['Third Film', 9303],
    ])
    // Each batch AirMeta is asked, as the Douban subjects it maps to TMDB.
    const matches: string[][] = []
    let busy = true
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname === 'movie.douban.com') {
        const items =
          url.pathname.endsWith('/wish') && url.searchParams.get('start') === '0'
            ? [...films].map(
                ([title, id]) =>
                  `<div class="item comment-item"><a title="${title}" href="https://movie.douban.com/subject/${id}/" class="nbg"></a></div>`,
              )
            : []
        return new Response(`<div class="grid-view">${items.join('')}</div></div><div class="aside">`)
      }
      if (url.origin === airMeta) {
        if (url.pathname === '/v1/providers') {
          return json({ providers: [{ id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' }] })
        }
        if (url.pathname.includes('/genre/')) return json({ genres: [] })
        if (url.pathname === '/v1/batch') {
          const { requests } = JSON.parse(String(init?.body)) as { requests: Array<{ path: string }> }
          const subjects = requests.map(({ path }) => /^\/v1\/ids\/douban\/film\/(\d+)$/.exec(path)?.[1] ?? path)
          matches.push(subjects)
          if (busy) return new Response(null, { status: 429, headers: { 'Retry-After': '45' } })
          return json({
            responses: subjects.map((subject) => ({
              status: 200,
              body: { tmdb: { kind: 'movie', id: Number(subject) } },
            })),
          })
        }
        // Saving a title names its item: the film as TMDB has it.
        const film = /^\/v1\/tmdb\/movie\/(\d+)$/.exec(url.pathname)
        const title = film && [...films].find(([, id]) => id === Number(film[1]))?.[0]
        if (title) return json({ id: Number(film[1]), title, release_date: '2020-01-01' })
      }
      return new Response(null, { status: 404 })
    })

    const created = await api('/api/connectors', member, {
      method: 'POST',
      body: JSON.stringify({ kind: 'douban', profileId: 'douban-test' }),
    })
    expect(created.status).toBe(201)
    const { id: connectorId } = (await created.json()) as { id: string }
    const queued = await api('/api/connector-sync-jobs', member, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'douban-sync' },
      body: JSON.stringify({ connectorId }),
    })
    expect(queued.status).toBe(201)
    const { id } = (await queued.json()) as { id: string }
    const readJob = async () => (await api(`/api/connector-sync-jobs/${id}`, member)).json()

    const subjects = ['9301', '9302', '9303']
    expect(await drain('subscription_check')).toBe(1)
    expect(matches).toEqual([subjects])
    expect(await readJob()).toMatchObject({ status: 'queued', error: null })
    expect((await libraryStates(member)).size).toBe(0)

    // While AirMeta's Retry-After holds, the job waits without asking it again.
    expect(await drain('subscription_check')).toBe(1)
    expect(matches).toEqual([subjects])
    expect(await readJob()).toMatchObject({ status: 'queued' })

    busy = false
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 46_000)
    try {
      expect(await drain('subscription_check')).toBe(1)
    } finally {
      clock.mockRestore()
    }
    expect(matches).toEqual([subjects, subjects])
    expect(await readJob()).toMatchObject({ status: 'completed', result: { saved: 3, unmatched: 0 } })
    expect([...(await libraryStates(member)).keys()].sort()).toEqual([
      'tmdb:movie:9301',
      'tmdb:movie:9302',
      'tmdb:movie:9303',
    ])

    // Synced again with nothing new on Douban, no film is looked up again: each carries its id.
    const again = await api('/api/connector-sync-jobs', member, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'douban-sync-again' },
      body: JSON.stringify({ connectorId }),
    })
    expect(again.status).toBe(201)
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000)
    try {
      expect(await drain('subscription_check')).toBe(1)
    } finally {
      later.mockRestore()
    }
    const { id: againId } = (await again.json()) as { id: string }
    expect(await (await api(`/api/connector-sync-jobs/${againId}`, member)).json()).toMatchObject({
      status: 'completed',
    })
    expect(matches).toEqual([subjects, subjects])
  })

  it('connects Trakt, keeps its tokens encrypted and brings its watchlist and history in [spec: imports/trakt-sync]', async () => {
    const unconfigured = await api(
      '/api/trakt-logins',
      member,
      { method: 'POST' },
      {
        ...testEnv,
        settings: { ...testEnv.settings, trakt: null },
      },
    )
    expect(unconfigured.status).toBe(503)

    const providers = (await (await api('/api/connectors/providers', member)).json()) as {
      items: Array<{ kind: string }>
    }
    expect(providers.items.map((item) => item.kind)).toContain('trakt')

    const started = await api('/api/trakt-logins', member, { method: 'POST' })
    expect(started.status).toBe(201)
    const login = (await started.json()) as { id: string; userCode: string; verificationUrl: string; status: string }
    expect(login).toMatchObject({
      status: 'pending',
      userCode: 'AIRKINO1',
      verificationUrl: 'https://trakt.tv/activate',
    })

    const checked = await api(`/api/trakt-logins/${login.id}`, member)
    const connected = (await checked.json()) as { status: string; connector: { id: string } }
    expect(connected).toMatchObject({
      status: 'connected',
      connector: { kind: 'trakt', displayName: 'Saltbo', requestPolicy: 'save' },
    })
    // Another member cannot read the sign-in.
    expect((await api(`/api/trakt-logins/${login.id}`, admin)).status).toBe(404)

    // Secrets never leave the server and are encrypted at rest.
    const listed = await (await api('/api/connectors', member)).text()
    expect(listed).not.toContain('trakt-access-token')
    expect(JSON.stringify(connected)).not.toContain('device-code-secret')
    const row = await env.DB.prepare('SELECT credentials_encrypted FROM connectors WHERE id = ?')
      .bind(connected.connector.id)
      .first<{ credentials_encrypted: string }>()
    expect(row?.credentials_encrypted).toMatch(/^v1\./)
    expect(row?.credentials_encrypted).not.toContain('trakt-access-token')
    const attempt = await env.DB.prepare('SELECT state_encrypted FROM connector_login_attempts WHERE id = ?')
      .bind(login.id)
      .first<{ state_encrypted: string | null }>()
    expect(attempt?.state_encrypted ?? '').not.toContain('device-code-secret')

    // Auto-request, then the first sync runs from the queue.
    const patched = await api(`/api/connectors/${connected.connector.id}`, member, {
      method: 'PATCH',
      headers: { 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify({ requestPolicy: 'request' }),
    })
    expect(patched.status).toBe(200)
    expect(await drain('subscription_check')).toBe(1)

    const states = await libraryStates(member)
    expect(states.get('tmdb:movie:9101')).toMatchObject({ savedAt: '2026-11-01T00:00:00.000Z', watchedAt: null })
    expect(states.get('tmdb:tv:9102')?.savedAt).toBeTruthy()
    expect(states.get('tmdb:movie:9103')?.watchedAt).toBe('2026-10-01T00:00:00.000Z')
    // The watchlist titles are requested; the watched film is not.
    expect(await requestedKeys(member)).toEqual(['tmdb:movie:9101', 'tmdb:tv:9102'])

    const after = (await (await api('/api/connectors', member)).json()) as {
      items: Array<{ kind: string; lastResult: Record<string, number> }>
    }
    expect(after.items.find((item) => item.kind === 'trakt')?.lastResult).toMatchObject({
      saved: 2,
      watched: 1,
      requested: 2,
    })
  })

  it('fails a list sync that cannot reach AirMeta and keeps the films and count it had [spec: imports/match-source-away]', async () => {
    const airMeta = 'https://airmeta.airkino.test'
    await env.DB.prepare(`UPDATE metadata_sources SET connection = 'proxy' WHERE provider = 'tmdb'`).run()
    const films: Record<string, number> = { harakiri: 9401, 'the-matrix': 9402 }
    let reachable = true
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.hostname === 'letterboxd.com') {
        const slugs = ['harakiri', 'the-matrix', 'still-matching']
        return new Response(
          `<meta property="og:title" content="Films">${slugs.map((slug) => `<li data-film-slug="${slug}"></li>`).join('')}`,
        )
      }
      if (url.origin === airMeta) {
        if (url.pathname === '/v1/providers') {
          return json({ providers: [{ id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' }] })
        }
        if (url.pathname.includes('/genre/')) return json({ genres: [] })
        if (url.pathname === '/v1/batch') {
          if (!reachable) throw new TypeError('Network connection lost.')
          const { requests } = JSON.parse(String(init?.body)) as { requests: Array<{ path: string }> }
          return json({
            responses: requests.map(({ path }) => {
              const id = films[/^\/v1\/ids\/letterboxd\/film\/(.+)$/.exec(path)?.[1] ?? '']
              // AirMeta is still matching the third film: a 503 for its id.
              return id ? { status: 200, body: { tmdb: { kind: 'movie', id } } } : { status: 503, body: null }
            }),
          })
        }
        const film = /^\/v1\/tmdb\/movie\/(\d+)$/.exec(url.pathname)
        if (film) return json({ id: Number(film[1]), title: `Film ${film[1]}`, release_date: '2020-01-01' })
      }
      return new Response(null, { status: 404 })
    })
    const created = await api('/api/import-lists', member, {
      method: 'POST',
      body: JSON.stringify({ url: 'https://letterboxd.com/someone/list/films/', policy: 'save' }),
    })
    expect(created.status).toBe(201)
    const { id } = (await created.json()) as { id: string }
    const readList = async () =>
      (
        (await (await api('/api/import-lists', member)).json()) as {
          items: Array<{ id: string; itemCount: number; lastError: string | null; lastResult: unknown }>
        }
      ).items.find((list) => list.id === id)
    expect(await drain('subscription_check')).toBe(1)
    const synced = await readList()
    expect(synced).toMatchObject({ itemCount: 2, lastError: null, lastResult: { pending: 1 } })

    // AirMeta out of reach: the sync fails with the reason, and the list keeps what it had.
    reachable = false
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect((await api(`/api/import-lists/${id}/syncs`, member, { method: 'POST' })).status).toBe(202)
    expect(await drain('subscription_check')).toBe(1)
    const failed = await readList()
    expect(failed?.lastError).toMatch(/AirMeta could not be reached/)
    expect(failed).toMatchObject({ itemCount: 2, lastResult: synced?.lastResult })
    expect([...(await libraryStates(member)).keys()].sort()).toEqual(['tmdb:movie:9401', 'tmdb:movie:9402'])
    const job = await env.DB.prepare(
      "SELECT status, error FROM jobs WHERE kind = 'subscription_check' AND dedupe_key = ? ORDER BY created_at DESC LIMIT 1",
    )
      .bind(id)
      .first<{ status: string; error: string | null }>()
    expect(job).toMatchObject({ status: 'failed', error: expect.stringMatching(/AirMeta could not be reached/) })
  })

  it('follows a list link, syncs it and requests its new titles [spec: imports/list-link-sync]', async () => {
    const refused = await api('/api/import-lists', member, {
      method: 'POST',
      body: JSON.stringify({ url: 'https://example.com/list/1' }),
    })
    expect(refused.status).toBe(422)
    // IMDb is not read; the answer points to MDBList.
    const imdb = await api('/api/import-lists', member, {
      method: 'POST',
      body: JSON.stringify({ url: 'https://www.imdb.com/list/ls055592025/' }),
    })
    expect(imdb.status).toBe(422)
    expect(await imdb.json()).toMatchObject({
      type: expect.stringMatching(/\/problems\/import-list-imdb$/),
      detail: expect.stringContaining('MDBList'),
    })

    const created = await api('/api/import-lists', member, {
      method: 'POST',
      body: JSON.stringify({
        url: 'https://mdblist.com/lists/someone/best-2020s',
        policy: 'request',
        frequency: 'daily',
      }),
    })
    expect(created.status).toBe(201)
    const list = (await created.json()) as { id: string; title: string }
    expect(list.title).toBe('MDBList someone/best-2020s')
    const again = await api('/api/import-lists', member, {
      method: 'POST',
      body: JSON.stringify({ url: 'https://mdblist.com/lists/someone/best-2020s' }),
    })
    expect(again.status).toBe(409)

    expect(await drain('subscription_check')).toBe(1)
    const lists = (await (await api('/api/import-lists', member)).json()) as {
      items: Array<Record<string, unknown>>
    }
    expect(lists.items).toEqual([
      expect.objectContaining({
        id: list.id,
        title: 'Best of the 2020s',
        provider: 'mdblist',
        frequency: 'daily',
        policy: 'request',
        itemCount: 2,
        inLibraryCount: 0,
        lastError: null,
        lastResult: { scanned: 2, added: 2, requested: 2, unmatched: 0, pending: 0 },
      }),
    ])
    expect(await requestedKeys(member)).toEqual(['tmdb:movie:9201', 'tmdb:movie:9202'])
    // Each film is made from one TMDB read, its card and its releases together.
    expect(filmReads.sort()).toEqual(['9201', '9202'])
    // Other members do not see it.
    expect(((await (await api('/api/import-lists', admin)).json()) as { items: unknown[] }).items).toEqual([])

    const patched = await api(`/api/import-lists/${list.id}`, member, {
      method: 'PATCH',
      headers: { 'content-type': 'application/merge-patch+json' },
      body: JSON.stringify({ frequency: 'weekly', policy: 'save' }),
    })
    expect(await patched.json()).toMatchObject({ frequency: 'weekly', policy: 'save' })
    const synced = await api(`/api/import-lists/${list.id}/syncs`, member, { method: 'POST' })
    expect(synced.status).toBe(202)
    expect(await drain('subscription_check')).toBe(1)
    expect(await requestedKeys(member)).toHaveLength(2)

    expect((await api(`/api/import-lists/${list.id}`, admin, { method: 'DELETE' })).status).toBe(404)
    expect((await api(`/api/import-lists/${list.id}`, member, { method: 'DELETE' })).status).toBe(204)
  })
})
