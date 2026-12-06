import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { downloadCompleted, downloadFailed } from '@server/modules/acquisition'
import { issueTorrentResourceRef } from '@server/modules/acquisition/usecases/download-resource-ref'
import { fileFiled } from '@server/modules/library'
import worker from '@server/worker'
import type { IndexerSearchItem } from '@shared/types/acquisition'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markTitle } from './library-fixtures'
import { connectNode } from './node-session'
import { insertRequest, requestedItemId } from './request-rows'
import { sessionCookie, sessionInsert } from './sessions'
import { addTmdbSource } from './tmdb-source'
import { authorizeZpanStorage, createMockZpanOAuth } from './zpan-oauth'

const RESOURCE_REF_SECRET = env.downloadResourceRefSecret
const testEnv = {
  ...env,
  downloadResourceRefSecret: RESOURCE_REF_SECRET,
}

type Session = { userId: string; cookie: string }

const zpan = createMockZpanOAuth('https://zpan.test')
type RequestBody = {
  id: string
  status: string
  kind: string
  title: string
  rejectionReason: string | null
  requester: { id: string; name: string }
  download?: { id: string; status: string; downloadedBytes: number; totalBytes: number | null } | null
}

function api(path: string, session: Session, init: RequestInit = {}, runEnv: typeof testEnv = testEnv) {
  const headers = new Headers(init.headers)
  headers.set('cookie', session.cookie)
  if (init.body) headers.set('content-type', 'application/json')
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

/** Configures a default ZPan storage and an Airkino downloader, the setup a download needs. */
async function configureDownloads(admin: Session) {
  const storage = await api('/api/storages', admin, {
    method: 'POST',
    body: JSON.stringify({
      name: 'ZPan',
      kind: 'zpan',
      endpoint: 'https://zpan.test',
      isDefault: true,
      credentials: {
        authorization: await authorizeZpanStorage(
          (path, init) => api(path, { ...admin, cookie: init?.cookie ?? admin.cookie }, init),
          zpan,
          admin.cookie,
          'https://zpan.test',
        ),
      },
    }),
  })
  expect(storage.status).toBe(201)
  const downloader = await api('/api/downloaders', admin, {
    method: 'POST',
    body: JSON.stringify({ description: 'Agent', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
  })
  expect(downloader.status).toBe(201)
  return { downloaderId: ((await downloader.json()) as { id: string }).id }
}

async function connectAgent(admin: Session, downloaderId: string) {
  const session = await connectNode((path, init) => api(path, admin, init), admin.cookie, downloaderId)
  expect(session.status).toBe(101)
  const ws = session.webSocket as WebSocket
  ws.accept()
  const welcome = nextWsMessage(ws)
  ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: '1.0.0' }))
  await welcome
  return ws
}

function nextWsMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket message')), 5_000)
    ws.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer)
        resolve(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data as ArrayBuffer))
      },
      { once: true },
    )
  })
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
}

/** How many more times ZPan fails to find a file it holds, as when the library files it. */
let unfoundFiles = 0

function upstream() {
  // The files ZPan holds once their uploads finish, so the library can find and file them.
  const stored = new Set<string>()
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    const oauth = await zpan.handle(request)
    if (oauth) return oauth
    if (url.origin === 'https://zpan.test' && !zpan.authorized(request)) return new Response(null, { status: 401 })
    if (url.hostname === 'api.themoviedb.org' && url.pathname.includes('/genre/')) return json({ genres: [] })
    const movie = url.hostname === 'api.themoviedb.org' && url.pathname.match(/^\/3\/movie\/(\d+)$/)
    if (movie) {
      return json({ id: Number(movie[1]), title: `Film ${movie[1]}`, release_date: '2026-03-01', poster_path: null })
    }
    const season = url.hostname === 'api.themoviedb.org' && url.pathname.match(/^\/3\/tv\/(\d+)\/season\/(\d+)$/)
    if (season) {
      return json({ id: 1, season_number: Number(season[2]), name: `Season ${season[2]}`, episodes: [] })
    }
    const series = url.hostname === 'api.themoviedb.org' && url.pathname.match(/^\/3\/tv\/(\d+)$/)
    if (series) {
      return json({
        id: Number(series[1]),
        name: `Series ${series[1]}`,
        first_air_date: '2026-03-01',
        poster_path: null,
      })
    }
    // ZPan already holds the file, so it finalizes the object at once (instant upload).
    // The film's folders do not exist yet, so ZPan lists none and the server creates them.
    if (url.origin === 'https://zpan.test' && url.pathname === '/api/objects' && request.method === 'GET') {
      const name = url.searchParams.get('name')
      if (name && stored.has(name) && unfoundFiles > 0) {
        unfoundFiles -= 1
        return new Response('unavailable', { status: 503 })
      }
      const items = name && stored.has(name) ? [{ id: 'object-1', name, size: 1_000 }] : []
      return json({ items, nextPageToken: null })
    }
    if (url.origin === 'https://zpan.test' && url.pathname === '/api/objects' && request.method === 'POST') {
      const body = (await request.json()) as { name: string; dirtype?: number }
      if (body.dirtype === 1) return json({ id: `folder-${body.name}`, name: body.name })
      stored.add(body.name)
      return json({ id: 'object-1', name: body.name, etag: 'etag-1' })
    }
    return new Response(null, { status: 404 })
  }
}

describe('requests API', () => {
  let alice: Session
  let bob: Session
  let admin: Session

  beforeEach(async () => {
    vi.stubGlobal('fetch', upstream())
    await addTmdbSource()
    alice = await signIn('Alice', 'user')
    bob = await signIn('Bob', 'user')
    admin = await signIn('Admin', 'admin')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function request(session: Session, body: unknown) {
    return api('/api/requests', session, { method: 'POST', body: JSON.stringify(body) })
  }

  async function pendingCount(session: Session) {
    const response = await api('/api/requests?status=pending&pageSize=1', session)
    return ((await response.json()) as { pagination: { totalItems: number } }).pagination.totalItems
  }

  it('a user requests an item and a duplicate open request is refused [spec: requests/create]', async () => {
    const created = await request(alice, { mediaKey: 'tmdb:movie:9001' })
    expect(created.status).toBe(201)
    expect(created.headers.get('Location')).toMatch(/\/api\/requests\/[0-9a-f-]{36}$/)
    const body = (await created.json()) as RequestBody
    expect(body).toMatchObject({
      status: 'pending',
      kind: 'movie',
      title: 'Film 9001',
      requester: { id: alice.userId, name: 'Alice' },
    })

    const mine = await api('/api/requests', alice)
    expect(((await mine.json()) as { items: RequestBody[] }).items.map((item) => item.status)).toEqual(['pending'])

    const duplicate = await request(alice, { mediaKey: 'tmdb:movie:9001' })
    expect(duplicate.status).toBe(409)
    expect(await duplicate.json()).toMatchObject({ type: expect.stringContaining('/problems/request-already-open') })

    const seasonless = await request(alice, { mediaKey: 'tmdb:tv:9001' })
    expect(seasonless.status).toBe(422)

    // A pending request can be withdrawn, after which the item can be asked for again.
    expect((await api(`/api/requests/${body.id}`, bob, { method: 'DELETE' })).status).toBe(404)
    expect((await api(`/api/requests/${body.id}`, alice, { method: 'DELETE' })).status).toBe(204)
    expect((await request(alice, { mediaKey: 'tmdb:movie:9001' })).status).toBe(201)
  })

  it('a work has one open request, which every member sees where it stands [spec: requests/one-per-work]', async () => {
    const first = await request(alice, { mediaKey: 'tmdb:movie:9010' })
    expect(first.status).toBe(201)
    const { id } = (await first.json()) as RequestBody

    // The second member is shown the open request instead of making another.
    const second = await request(bob, { mediaKey: 'tmdb:movie:9010' })
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({
      type: expect.stringContaining('/problems/request-already-open'),
      openRequestId: id,
    })

    for (const session of [alice, bob]) {
      const response = await api('/api/availability?mediaKeys=tmdb:movie:9010', session)
      const { items } = (await response.json()) as { items: Array<{ state: string; requests: Array<{ id: string }> }> }
      expect(items[0]).toMatchObject({ state: 'requested', requests: [{ id, status: 'pending' }] })
    }
    // My requests lists what the member made; only the requester or an administrator withdraws it.
    expect(((await (await api('/api/requests', bob)).json()) as { items: RequestBody[] }).items).toEqual([])
    expect((await api(`/api/requests/${id}`, bob, { method: 'DELETE' })).status).toBe(404)
  })

  it("requesting marks the work wanted on the requester's own list, leaving an existing mark alone [spec: requests/marks-list]", async () => {
    const watchedAt = '2025-01-02T00:00:00.000Z'
    await markTitle({
      userId: alice.userId,
      mediaType: 'movie',
      tmdbId: 9012,
      savedAt: Date.parse(watchedAt),
      watched: true,
    })
    expect((await request(alice, { mediaKey: 'tmdb:movie:9011' })).status).toBe(201)
    expect((await request(alice, { mediaKey: 'tmdb:tv:9011', seasonNumber: 1 })).status).toBe(201)
    expect((await request(alice, { mediaKey: 'tmdb:movie:9012' })).status).toBe(201)

    const states = (await (await api('/api/library/states', alice)).json()) as {
      items: Array<{ mediaKey: string; savedAt: string | null; watchedAt: string | null }>
    }
    const byKey = new Map(states.items.map((item) => [item.mediaKey, item]))
    expect(byKey.get('tmdb:movie:9011')?.savedAt).toEqual(expect.any(String))
    expect(byKey.get('tmdb:movie:9011')?.watchedAt).toBeNull()
    expect(byKey.get('tmdb:tv:9011')?.savedAt).toEqual(expect.any(String))
    expect(byKey.get('tmdb:movie:9012')).toMatchObject({ savedAt: watchedAt, watchedAt })
    // Nothing is marked on another member's list.
    expect(((await (await api('/api/library/states', bob)).json()) as { items: unknown[] }).items).toEqual([])
  })

  it("lists a member's author follows, with what each gets, until unfollowed [spec: books/followed-authors]", async () => {
    const follow = (userId: string, subjectKey: string, extra: { scope: string; formats: string }) =>
      env.DB.prepare(
        `INSERT INTO subscriptions (id, user_id, source, source_key, action, scope, book_formats, created_at, updated_at)
         VALUES (?, ?, 'author', ?, 'request', ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), userId, subjectKey, extra.scope, extra.formats, Date.now(), Date.now())
    await env.DB.batch([
      follow(alice.userId, 'openlibrary:author:OL31353A', { scope: 'new', formats: 'both' }),
      follow(alice.userId, 'doubanbook:author:4561353', { scope: 'all', formats: 'ebook' }),
      follow(bob.userId, 'openlibrary:author:OL31353A', { scope: 'new', formats: 'ebook' }),
    ])
    const authors = async () =>
      (
        (await (await api('/api/subscriptions?subject=author', alice)).json()) as {
          items: Array<{ subject: string; subjectKey: string; mode: string; scope: string; bookFormats: string }>
        }
      ).items
    const listed = await authors()
    expect(
      listed.map((item) => [item.subjectKey, item.subject, item.mode, item.scope, item.bookFormats]).sort(),
    ).toEqual([
      ['doubanbook:author:4561353', 'author', 'auto', 'all', 'ebook'],
      ['openlibrary:author:OL31353A', 'author', 'auto', 'new', 'both'],
    ])
    expect((await api('/api/subscriptions/openlibrary:author:OL31353A', alice, { method: 'DELETE' })).status).toBe(204)
    expect((await authors()).map((item) => item.subjectKey)).toEqual(['doubanbook:author:4561353'])
    // Bob's follow of the same author stays.
    const bobs = (await (await api('/api/subscriptions?subject=author', bob)).json()) as { items: unknown[] }
    expect(bobs.items).toHaveLength(1)
  })

  it('unfollowing withdraws the requests the follow made that have not started downloading [spec: music/artist-unfollow]', async () => {
    const artist = 'musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const subscriptionId = crypto.randomUUID()
    const now = Date.now()
    const album = (n: number) => `musicbrainz:release-group:a74b1b7f-71a5-4011-9441-d0b5e41227${10 + n}`
    const items = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => requestedItemId(album(n), `Album ${n}`)))
    const insert = (
      id: string,
      n: number,
      status: 'pending' | 'approved' | 'completed',
      owner: string | null = subscriptionId,
    ) =>
      insertRequest({
        id,
        userId: alice.userId,
        itemId: items[n - 1] as string,
        status,
        subscriptionId: owner,
        at: now,
      })
    const download = (id: string, status: string, requestId: string) =>
      env.DB.prepare(
        `INSERT INTO downloads (id, user_id, idempotency_key, request_hash, resource_ref, resource_kind, resource_key, downloader_id, spec_json, status, request_id, created_at, updated_at)
         VALUES (?, ?, ?, 'hash', 'ref', 'release', ?, 'unfollow-node', '{}', ?, ?, ?, ?)`,
      ).bind(id, alice.userId, id, id, status, requestId, now, now)
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO subscriptions (id, user_id, source, source_key, action, scope, title, created_at, updated_at)
         VALUES (?, ?, 'artist', ?, 'request', 'new', 'Radiohead', ?, ?)`,
      ).bind(subscriptionId, alice.userId, artist, now, now),
      env.DB.prepare(
        `INSERT INTO downloaders (id, kind, endpoint, created_at, updated_at) VALUES ('unfollow-node', 'airkino_agent', 'https://node.test', ?, ?)`,
      ).bind(now, now),
      insert('pending', 1, 'pending'),
      insert('searching', 2, 'approved'),
      insert('failed', 3, 'approved'),
      insert('downloading', 4, 'approved'),
      insert('done', 5, 'completed'),
      insert('own', 6, 'pending', null),
      download('dl-running', 'running', 'downloading'),
      download('dl-failed', 'failed', 'failed'),
    ])
    const page = (await (await api(`/api/music-library/page-state/${artist}`, alice)).json()) as {
      follow: { subjectKey: string; mode: string } | null
    }
    expect(page.follow).toMatchObject({ subjectKey: artist, mode: 'auto' })

    expect((await api(`/api/subscriptions/${artist}`, alice, { method: 'DELETE' })).status).toBe(204)
    const { results } = await env.DB.prepare(
      'SELECT id, status, deleted_at FROM requests WHERE requested_by_user_id = ? ORDER BY id',
    )
      .bind(alice.userId)
      .all<{ id: string; status: string; deleted_at: number | null }>()
    expect(
      Object.fromEntries(results.map((row) => [row.id, row.deleted_at === null ? row.status : 'withdrawn'])),
    ).toEqual({
      done: 'completed',
      downloading: 'approved',
      failed: 'withdrawn',
      own: 'pending',
      pending: 'withdrawn',
      searching: 'withdrawn',
    })
    expect((await api(`/api/subscriptions/${artist}`, alice, { method: 'DELETE' })).status).toBe(404)
  })

  it('an artist or an author is followed, not requested [spec: music/artist-unfollow]', async () => {
    for (const mediaKey of ['musicbrainz:artist:a74b1b7f-71a5-4011-9441-d0b5e4122711', 'openlibrary:author:OL31353A']) {
      const response = await request(alice, { mediaKey })
      expect(response.status).toBe(422)
    }
    // The follow fields are gone from the API.
    expect((await request(alice, { mediaKey: 'tmdb:tv:9002', seasonNumber: 1, follow: true })).status).toBe(422)
  })

  it('each user reads whether their own requests are approved automatically [spec: requests/own-policy]', async () => {
    const policy = async (session: Session) => {
      const response = await api('/api/request-policy', session)
      expect(response.status).toBe(200)
      expect(response.headers.get('Cache-Control')).toBe('private, no-store')
      return response.json()
    }
    expect(await policy(alice)).toEqual({ autoApprove: false, weeklyQuotas: {} })
    expect(await policy(admin)).toEqual({ autoApprove: true, weeklyQuotas: {} })

    const set = await api(`/api/request-policies/${alice.userId}`, admin, {
      method: 'PUT',
      body: JSON.stringify({ autoApprove: true }),
    })
    expect(set.status).toBe(200)
    expect(await policy(alice)).toEqual({ autoApprove: true, weeklyQuotas: {} })
    expect(await policy(bob)).toEqual({ autoApprove: false, weeklyQuotas: {} })
  })

  it('users see only their own requests and administrators see all [spec: requests/visibility]', async () => {
    await request(alice, { mediaKey: 'tmdb:movie:9002' })
    await request(bob, { mediaKey: 'tmdb:movie:9003' })

    const forAlice = (await (await api('/api/requests', alice)).json()) as { items: RequestBody[] }
    expect(forAlice.items.map((item) => item.requester.name)).toEqual(['Alice'])
    expect((await api(`/api/requests?requestedByUserId=${bob.userId}`, alice)).status).toBe(403)

    const forAdmin = (await (await api('/api/requests', admin)).json()) as { items: RequestBody[] }
    expect(forAdmin.items.map((item) => item.requester.name)).toEqual(expect.arrayContaining(['Alice', 'Bob']))
    const onlyBob = (await (await api(`/api/requests?requestedByUserId=${bob.userId}`, admin)).json()) as {
      items: RequestBody[]
    }
    expect(onlyBob.items.map((item) => item.requester.name)).toEqual(['Bob'])
  })

  it('administrators approve and reject; the requester sees the reason [spec: requests/approve-reject]', async () => {
    const toApprove = (await (await request(alice, { mediaKey: 'tmdb:movie:9004' })).json()) as RequestBody
    const toReject = (await (await request(alice, { mediaKey: 'tmdb:movie:9005' })).json()) as RequestBody
    const before = await pendingCount(admin)

    expect((await api(`/api/requests/${toApprove.id}/approval`, alice, { method: 'PUT' })).status).toBe(403)
    const approved = await api(`/api/requests/${toApprove.id}/approval`, admin, { method: 'PUT' })
    expect(approved.status).toBe(200)
    expect(await approved.json()).toMatchObject({ status: 'approved' })
    expect(await pendingCount(admin)).toBe(before - 1)

    const rejected = await api(`/api/requests/${toReject.id}/rejection`, admin, {
      method: 'PUT',
      body: JSON.stringify({ reason: 'Not available in good quality' }),
    })
    expect(rejected.status).toBe(200)
    expect(await pendingCount(admin)).toBe(before - 2)
    const seen = (await (await api(`/api/requests/${toReject.id}`, alice)).json()) as RequestBody
    expect(seen).toMatchObject({ status: 'rejected', rejectionReason: 'Not available in good quality' })

    const again = await api(`/api/requests/${toApprove.id}/rejection`, admin, {
      method: 'PUT',
      body: JSON.stringify({}),
    })
    expect(again.status).toBe(409)
    // Approved and still waiting for a release, it can be withdrawn.
    expect((await api(`/api/requests/${toApprove.id}`, alice, { method: 'DELETE' })).status).toBe(204)
  })

  it("a playlist's songs are looked up among a member's requests in batches D1 accepts, withdrawn ones only when asked [spec: music/playlist-auto-download-matched]", async () => {
    const member = await signIn('Playlist Fan', 'user')
    const deps = createDeps(testEnv)
    const repo = deps.requestsRepo
    const ids = Array.from({ length: 230 }, () => crypto.randomUUID())
    const keys = ids.map((id) => `musicbrainz:recording:${id}`)
    const now = Date.now()
    for (const [index, externalId] of ids.entries()) {
      if (index % 50 !== 0) continue
      const [itemId] = await deps.libraryCatalog.describe({
        collection: 'music',
        items: [
          { key: { type: 'Audio', provider: 'musicbrainz-recording', externalId }, card: { title: `Song ${index}` } },
        ],
      })
      await repo.create({
        id: crypto.randomUUID(),
        requestedByUserId: member.userId,
        itemId,
        createdAt: now + index,
        status: 'approved',
        subscriptionId: null,
      })
    }
    const found = await repo.listForRequester(member.userId, keys)
    expect(found.map((item) => item.mediaKey)).toEqual([keys[200], keys[150], keys[100], keys[50], keys[0]])

    expect(await repo.withdraw(found[0].id, member.userId, now, ['approved'])).toBe(true)
    expect(await repo.listForRequester(member.userId, keys)).toHaveLength(4)
    expect(await repo.listForRequester(member.userId, keys, { includeWithdrawn: true })).toHaveLength(5)
  })

  it('a download started from an approved request completes it [spec: requests/fulfil]', async () => {
    const asked = (await (await request(alice, { mediaKey: 'tmdb:movie:9001' })).json()) as RequestBody
    const { downloaderId } = await configureDownloads(admin)
    const agent = await connectAgent(admin, downloaderId)
    const release = { title: 'Film.9001.2160p', magnetUrl: 'magnet:?xt=urn:btih:feedface' } as IndexerSearchItem
    const ref = await issueTorrentResourceRef(RESOURCE_REF_SECRET, admin.userId, 'tmdb:movie:9001', release)
    const otherRef = await issueTorrentResourceRef(RESOURCE_REF_SECRET, admin.userId, 'tmdb:movie:1', release)
    const startDownload = (resourceRef: string, key: string) =>
      api('/api/downloads', admin, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ resourceRef, downloaderId, requestId: asked.id }),
      })

    const tooEarly = await startDownload(ref.resourceRef, 'request-download-early')
    expect(tooEarly.status).toBe(409)
    expect(await tooEarly.json()).toMatchObject({ type: expect.stringContaining('/problems/request-not-fulfillable') })

    await api(`/api/requests/${asked.id}/approval`, admin, { method: 'PUT' })
    expect((await startDownload(otherRef.resourceRef, 'request-download-other')).status).toBe(409)
    const assigned = nextWsMessage(agent)
    const started = await startDownload(ref.resourceRef, 'request-download')
    expect(started.status).toBe(201)
    const download = (await started.json()) as { id: string }
    const { uploadToken } = JSON.parse(await assigned) as { uploadToken: string }

    const inProgress = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody
    expect(inProgress).toMatchObject({ status: 'approved', download: { id: download.id, status: 'submitted' } })

    const uploaded = await app.fetch(
      new Request(`https://airkino.test/api/downloads/${download.id}/manifest`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${uploadToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ files: [{ path: 'Film 9001.mkv', sizeBytes: 1_000 }], partSizeBytes: 1_000 }),
      }),
      testEnv,
    )
    expect(uploaded.status).toBe(200)
    const done = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody
    expect(done).toMatchObject({ status: 'completed', download: { status: 'completed', totalBytes: 1_000 } })

    // The requests' subscribers are safe to run twice: delivered again, the request stays completed
    // when it was, and nothing fails to be retried.
    const deps = createDeps(testEnv)
    await deps.events.publish(
      downloadCompleted({ downloadId: download.id, requestId: asked.id, releaseTitle: 'Film.9001.2160p' }),
    )
    await deps.events.publish(fileFiled({ fileId: crypto.randomUUID(), downloadId: download.id }))
    const again = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody
    expect(again).toMatchObject({ status: 'completed', download: { id: download.id, status: 'completed' } })
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE kind = 'event_delivery'`).first('n')).toBe(0)
    agent.close(1000, 'done')
  })

  it('a request still completes when filing its download had to be retried [spec: requests/completes-after-filing-retry]', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'info').mockImplementation(() => undefined)
    // Alice hears of her requests on her own channel.
    const bound = await api('/api/me/notification-channel', alice, {
      method: 'PUT',
      body: JSON.stringify({
        kind: 'ntfy',
        config: { topic: 'alice-airkino' },
        language: 'en',
        events: ['request-completed'],
      }),
    })
    const channelId = ((await bound.json()) as { channel: { id: string } }).channel.id
    const completedNotices = async () =>
      (
        await env.DB.prepare(
          `SELECT COUNT(*) AS n FROM notification_deliveries WHERE channel_id = ? AND event = 'request-completed'`,
        )
          .bind(channelId)
          .first<{ n: number }>()
      )?.n

    // Given an approved request whose download finished, and filing its file fails the first time.
    const asked = (await (await request(alice, { mediaKey: 'tmdb:movie:9002' })).json()) as RequestBody
    await api(`/api/requests/${asked.id}/approval`, admin, { method: 'PUT' })
    const { downloaderId } = await configureDownloads(admin)
    const agent = await connectAgent(admin, downloaderId)
    const release = { title: 'Film.9002.1080p', magnetUrl: 'magnet:?xt=urn:btih:facefeed' } as IndexerSearchItem
    const ref = await issueTorrentResourceRef(RESOURCE_REF_SECRET, admin.userId, 'tmdb:movie:9002', release)
    const assigned = nextWsMessage(agent)
    const started = await api('/api/downloads', admin, {
      method: 'POST',
      headers: { 'Idempotency-Key': 'filing-retried' },
      body: JSON.stringify({ resourceRef: ref.resourceRef, downloaderId, requestId: asked.id }),
    })
    expect(started.status).toBe(201)
    const download = (await started.json()) as { id: string }
    const { uploadToken } = JSON.parse(await assigned) as { uploadToken: string }
    unfoundFiles = 1
    // The queue's messages are held, so the job runner runs the kept filing when this test says.
    const held: Array<{ type: string; jobId?: string }> = []
    const queueEnv = {
      ...testEnv,
      MEDIA_DOWNLOAD_DISPATCH: { send: async (message: { type: string }) => void held.push(message) },
    } as unknown as typeof testEnv
    const uploaded = await app.fetch(
      new Request(`https://airkino.test/api/downloads/${download.id}/manifest`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${uploadToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ files: [{ path: 'Film 9002.mkv', sizeBytes: 1_000 }], partSizeBytes: 1_000 }),
      }),
      queueEnv,
    )
    expect(uploaded.status).toBe(200)
    expect(unfoundFiles).toBe(0)
    const waiting = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody
    expect(waiting).toMatchObject({ status: 'approved', download: { status: 'completed' } })
    expect(await completedNotices()).toBe(0)
    const kept = await env.DB.prepare(`SELECT id, payload FROM jobs WHERE kind = 'event_delivery'`).all<{
      id: string
      payload: string
    }>()
    expect(kept.results).toHaveLength(1)
    expect(JSON.parse(kept.results[0]?.payload ?? '{}')).toMatchObject({ subscriber: 'library.file-downloaded-file' })

    // When the filing is retried by the job runner, from its queue message, and succeeds.
    const jobId = kept.results[0]?.id as string
    const message = held.find((sent) => sent.type === 'job' && sent.jobId === jobId)
    expect(message).toBeDefined()
    const deliver = async () => {
      const ack = vi.fn()
      const batch = { messages: [{ id: 'm1', body: message, ack, retry: vi.fn() }] }
      await worker.queue(batch as unknown as Parameters<typeof worker.queue>[0], queueEnv)
      expect(ack).toHaveBeenCalled()
    }
    await deliver()
    expect(await env.DB.prepare('SELECT status FROM jobs WHERE id = ?').bind(jobId).first('status')).toBe('succeeded')

    // Then the request is completed and its requester is told once.
    const done = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody
    expect(done).toMatchObject({ status: 'completed' })
    expect(await completedNotices()).toBe(1)
    // The same message delivered again runs nothing and tells nobody twice.
    await deliver()
    expect(await completedNotices()).toBe(1)
    agent.close(1000, 'done')
    warn.mockRestore()
    error.mockRestore()
  })

  it('tells the requester once of a failed download, however often its failure is delivered', async () => {
    const bound = await api('/api/me/notification-channel', alice, {
      method: 'PUT',
      body: JSON.stringify({
        kind: 'ntfy',
        config: { topic: 'alice-airkino' },
        language: 'en',
        events: ['download-failed'],
      }),
    })
    const channelId = ((await bound.json()) as { channel: { id: string } }).channel.id
    const routed = await api('/api/notifications/routes/download-failed/requester', admin, {
      method: 'PUT',
      body: JSON.stringify({ enabled: true }),
    })
    expect(routed.status).toBe(200)
    const asked = (await (await request(alice, { mediaKey: 'tmdb:movie:9003' })).json()) as RequestBody
    const deps = createDeps(testEnv)
    const failed = downloadFailed({
      downloadId: crypto.randomUUID(),
      requestId: asked.id,
      title: 'Film.9003',
      error: 'no peers',
    })
    await deps.events.publish(failed)
    await deps.events.publish(failed)
    const notices = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM notification_deliveries WHERE channel_id = ? AND event = 'download-failed'`,
    )
      .bind(channelId)
      .first('n')
    expect(notices).toBe(1)
  })

  it('a season request refuses a release for another season [spec: requests/fulfil]', async () => {
    const created = await request(alice, { mediaKey: 'tmdb:tv:1399', seasonNumber: 2 })
    expect(created.status).toBe(201)
    const asked = (await created.json()) as RequestBody
    await api(`/api/requests/${asked.id}/approval`, admin, { method: 'PUT' })
    const { downloaderId } = await configureDownloads(admin)
    const startDownload = async (title: string, key: string) => {
      const release = { title, magnetUrl: 'magnet:?xt=urn:btih:feedface' } as IndexerSearchItem
      const ref = await issueTorrentResourceRef(RESOURCE_REF_SECRET, admin.userId, 'tmdb:tv:1399', release)
      return api('/api/downloads', admin, {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({ resourceRef: ref.resourceRef, downloaderId, requestId: asked.id }),
      })
    }

    const wrongSeason = await startDownload('Fake.Series.1399.S01.1080p', 'request-download-wrong-season')
    expect(wrongSeason.status).toBe(409)
    expect(await wrongSeason.json()).toMatchObject({
      type: expect.stringContaining('/problems/request-season-mismatch'),
      detail: expect.stringContaining('season 2'),
    })
    const unmarked = await startDownload('Fake.Series.1399.1080p', 'request-download-no-season')
    expect(unmarked.status).toBe(409)
    expect(
      (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody,
    ).toMatchObject({ status: 'approved', download: null })

    expect((await startDownload('Fake.Series.1399.S01-S03.1080p', 'request-download-pack')).status).toBe(201)
  })

  it('approving a request asks automatic fulfilment to find its release [spec: requests/approval-fulfils]', async () => {
    const asked = (await (await request(alice, { mediaKey: 'tmdb:movie:9010' })).json()) as RequestBody
    const sent: unknown[] = []
    const queueEnv = {
      ...testEnv,
      MEDIA_DOWNLOAD_DISPATCH: {
        send: async (message: unknown) => {
          sent.push(message)
        },
      },
    } as unknown as typeof testEnv
    const approved = await api(`/api/requests/${asked.id}/approval`, admin, { method: 'PUT' }, queueEnv)
    expect(approved.status).toBe(200)
    expect(sent).toEqual([expect.objectContaining({ type: 'request_fulfilment', requestId: asked.id })])

    // The queue runs it: no indexer is enabled yet, so the request needs an administrator.
    const ack = vi.fn()
    await worker.queue(
      { messages: [{ body: sent[0], ack, retry: vi.fn() }] } as unknown as MessageBatch<never>,
      testEnv,
    )
    expect(ack).toHaveBeenCalled()
    const seen = (await (await api(`/api/requests/${asked.id}`, alice)).json()) as RequestBody & {
      stage: string
      fulfilmentMessage: string | null
    }
    expect(seen).toMatchObject({
      status: 'approved',
      stage: 'failed',
      fulfilmentMessage: 'no-indexer',
      fulfilmentDetail: null,
    })
    const attention = (await (await api('/api/requests?group=attention', admin)).json()) as { items: RequestBody[] }
    expect(attention.items.map((item) => item.id)).toEqual([asked.id])

    // A search that found releases the rules turned down keeps how many and why.
    const repo = createDeps(testEnv).requestsRepo
    await repo.setFulfilment(
      asked.id,
      {
        fulfilment: 'waiting',
        fulfilmentMessage: 'no-release',
        fulfilmentDetail: { found: 5, rejections: ['too-few-seeders', 'tier-not-wanted'] },
        lastSearchedAt: Date.now(),
        nextSearchAt: Date.now() + 60_000,
      },
      Date.now(),
    )
    expect(await (await api(`/api/requests/${asked.id}`, admin)).json()).toMatchObject({
      fulfilmentMessage: 'no-release',
      fulfilmentDetail: { found: 5, rejections: ['too-few-seeders', 'tier-not-wanted'] },
    })
    // The next search that records nothing clears it.
    await repo.setFulfilment(
      asked.id,
      { fulfilment: 'waiting', fulfilmentMessage: 'not-released', lastSearchedAt: null, nextSearchAt: null },
      Date.now(),
    )
    expect(await (await api(`/api/requests/${asked.id}`, admin)).json()).toMatchObject({ fulfilmentDetail: null })
  })

  it('a release an administrator picks starts the download for the requester, who can cancel it [spec: requests/manual-pick-api, requests/cancel]', async () => {
    const asked = (await (await request(alice, { mediaKey: 'tmdb:movie:9011' })).json()) as RequestBody
    await api(`/api/requests/${asked.id}/approval`, admin, { method: 'PUT' })
    const { downloaderId } = await configureDownloads(admin)
    const agent = await connectAgent(admin, downloaderId)
    const pick = (session: Session) =>
      api(`/api/requests/${asked.id}/fulfilment`, session, {
        method: 'PUT',
        body: JSON.stringify({ title: 'Film.9011.1080p.WEB-DL', magnetUrl: `magnet:?xt=urn:btih:${'a'.repeat(40)}` }),
      })
    expect((await pick(alice)).status).toBe(403)
    const assigned = nextWsMessage(agent)
    const picked = await pick(admin)
    expect(picked.status).toBe(200)
    await assigned
    const linked = (await (await api(`/api/requests/${asked.id}?include=download`, alice)).json()) as RequestBody & {
      stage: string
    }
    expect(linked).toMatchObject({ stage: 'downloading', download: { status: 'submitted' } })
    // The requester owns the download.
    const downloadId = linked.download?.id as string
    expect((await api(`/api/downloads/${downloadId}`, alice)).status).toBe(200)
    // A second pick while it downloads is refused.
    expect((await pick(admin)).status).toBe(409)

    // Bob cannot cancel Alice's request; Alice can, which stops the download and withdraws it.
    expect((await api(`/api/requests/${asked.id}/cancellation`, bob, { method: 'PUT' })).status).toBe(404)
    const cancelled = await api(`/api/requests/${asked.id}/cancellation`, alice, { method: 'PUT' })
    expect(cancelled.status).toBe(204)
    expect((await api(`/api/requests/${asked.id}`, alice)).status).toBe(404)
    const download = (await (await api(`/api/downloads/${downloadId}`, alice)).json()) as { status: string }
    expect(download.status).toBe('canceled')
    // Nothing is downloading any more.
    expect((await api(`/api/requests/${asked.id}/cancellation`, alice, { method: 'PUT' })).status).toBe(404)
    agent.close(1000, 'done')
  })
})
