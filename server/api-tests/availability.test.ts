import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { issueTorrentResourceRef } from '@server/security/download-resource-ref'
import { hashSecret } from '@server/usecases/identity'
import type { SeasonAvailability, TitleAvailability } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectNode } from './node-session'

const CREDENTIALS_SECRET = '0123456789abcdef0123456789abcdef'
const RESOURCE_REF_SECRET = 'fedcba9876543210fedcba9876543210'
const MOCK_S3_ORIGIN = 'https://s3.availability.test'
const PIECE_LENGTH = 16
const INFO_HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'
// The torrent: a 10-byte poster, then a 60-byte film, laid end to end over 5 pieces.
const TORRENT = Uint8Array.from({ length: 70 }, (_, i) => (i * 7 + 3) % 256)
const LAYOUT = {
  pieceLength: PIECE_LENGTH,
  pieceCount: Math.ceil(TORRENT.length / PIECE_LENGTH),
  totalBytes: TORRENT.length,
  files: [
    { index: 0, path: 'Sintel/poster.jpg', offset: 0, length: 10 },
    { index: 1, path: 'Sintel/Sintel.mp4', offset: 10, length: 60 },
  ],
}
const FILM = TORRENT.slice(10)

const testEnv = {
  ...env,
  CONNECTOR_CREDENTIALS_SECRET: CREDENTIALS_SECRET,
  DOWNLOAD_RESOURCE_REF_SECRET: RESOURCE_REF_SECRET,
}

afterEach(() => vi.unstubAllGlobals())

function apiFetch(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (typeof init?.body === 'string' && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  const url = path.startsWith('https://') ? path : `https://airkino.test${path}`
  return app.fetch(new Request(url, { ...init, headers }), testEnv, {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
    props: {},
  } as unknown as ExecutionContext)
}

async function signIn(label: string, role: 'admin' | 'user') {
  const userId = crypto.randomUUID()
  const token = crypto.randomUUID()
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users
        (id, name, oidc_email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    ).bind(
      userId,
      label,
      `${label}@airkino.test`,
      role,
      'https://issuer.airkino.test',
      `subject-${userId}`,
      now,
      Date.now(),
      Date.now(),
    ),
    env.DB.prepare(
      `INSERT INTO application_sessions (id, token_hash, user_id, expires_at, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      await hashSecret(token),
      userId,
      new Date(Date.now() + 3_600_000).toISOString(),
      now,
      now,
    ),
  ])
  return { userId, cookie: `__Host-airkino_session=${token}` }
}

/** The S3 storage: an archived object exists, and links to it are presigned. */
function stubS3() {
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    if (new URL(request.url).origin !== MOCK_S3_ORIGIN) return originalFetch(input, init)
    if (request.method === 'HEAD') return new Response(null, { status: 200 })
    return new Response('Unhandled mock S3 route', { status: 404 })
  })
}

/** The agent's side of the hub: it answers each stream.want by uploading the pieces. */
function connectAgent(ws: WebSocket) {
  const assignments: Array<{ downloadId: string; uploadToken: string }> = []
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.type === 'task.assign') assignments.push(message)
    if (message.type !== 'stream.want') return
    const assignment = assignments.find((candidate) => candidate.downloadId === message.downloadId)
    const file = LAYOUT.files.find((candidate) => candidate.index === message.fileIdx)
    if (!assignment || !file) return
    void (async () => {
      for (let piece = Math.floor((file.offset + message.offset) / PIECE_LENGTH); piece < LAYOUT.pieceCount; piece++) {
        const body = TORRENT.slice(piece * PIECE_LENGTH, Math.min(TORRENT.length, (piece + 1) * PIECE_LENGTH))
        await apiFetch(`/api/downloads/${message.downloadId}/stream-pieces/${piece}`, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${assignment.uploadToken}`,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(body.length),
          },
          body,
        })
      }
    })()
  })
  return { assignments }
}

async function configureInstance() {
  const admin = await signIn('availability-admin', 'admin')
  const storageRes = await apiFetch('/api/storages', {
    method: 'POST',
    cookie: admin.cookie,
    body: JSON.stringify({
      name: 'Media S3',
      kind: 's3',
      endpoint: MOCK_S3_ORIGIN,
      bucket: 'media',
      prefix: 'library',
      isDefault: true,
      credentials: { accessKeyId: 'AKIA_AVAIL', secretAccessKey: 'SECRET_AVAIL' },
    }),
  })
  expect(storageRes.status).toBe(201)
  const storage = (await storageRes.json()) as { id: string }
  const downloaderRes = await apiFetch('/api/downloaders', {
    method: 'POST',
    cookie: admin.cookie,
    body: JSON.stringify({ description: 'Agent', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
  })
  const downloader = (await downloaderRes.json()) as { id: string }
  const wsRes = await connectNode(apiFetch, admin.cookie, downloader.id)
  expect(wsRes.status).toBe(101)
  const ws = wsRes.webSocket as WebSocket
  ws.accept()
  const agent = connectAgent(ws)
  ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: '2.0.0' }))
  return { admin, storage, downloader, ws, agent }
}

/** A member's approved request, which the administrator fulfils with a running download of Sintel. */
async function fulfilRequest(instance: Awaited<ReturnType<typeof configureInstance>>, requesterId: string) {
  const requestId = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO requests (id, requested_by_user_id, media_key, season_number, status, display_json, created_at, updated_at)
     VALUES (?, ?, 'tmdb:movie:45745', NULL, 'approved', ?, ?, ?)`,
  )
    .bind(requestId, requesterId, JSON.stringify({ title: 'Sintel', year: '2010', imageUrl: null }), 1, 1)
    .run()
  const { resourceRef } = await issueTorrentResourceRef(
    RESOURCE_REF_SECRET,
    instance.admin.userId,
    'tmdb:movie:45745',
    {
      id: `item-${crypto.randomUUID()}`,
      downloadTarget: null,
      title: 'Sintel (2010)',
      fileName: null,
      indexer: 'mock',
      size: TORRENT.length,
      seeders: 10,
      leechers: 1,
      files: 2,
      protocol: 'torrent',
      publishDate: '2026-11-30T00:00:00.000Z',
      downloadUrl: null,
      magnetUrl: `magnet:?xt=urn:btih:${INFO_HASH}`,
      infoUrl: null,
      infoHash: INFO_HASH,
      categories: [],
      categoryIds: [],
      indexerFlags: [],
      imdbId: null,
      tmdbId: null,
      tvdbId: null,
    },
  )
  const created = await apiFetch('/api/downloads', {
    method: 'POST',
    cookie: instance.admin.cookie,
    headers: { 'Idempotency-Key': `dl-${crypto.randomUUID()}` },
    body: JSON.stringify({
      resourceRef,
      downloaderId: instance.downloader.id,
      storageId: instance.storage.id,
      requestId,
    }),
  })
  expect(created.status).toBe(201)
  const { id } = (await created.json()) as { id: string }
  await waitFor(async () => instance.agent.assignments.find((a) => a.downloadId === id) ?? null)
  instance.ws.send(
    JSON.stringify({ type: 'task.metadata', downloadId: id, infoHash: INFO_HASH, name: 'Sintel', ...LAYOUT }),
  )
  await waitFor(async () => {
    const res = await apiFetch(`/api/downloads/${id}/files`, { cookie: instance.admin.cookie })
    return ((await res.json()) as { items: unknown[] }).items.length > 0 ? true : null
  })
  return { downloadId: id, requestId }
}

async function indexFile(
  storageId: string,
  input: { tmdbId: number; mediaType: 'movie' | 'series'; season?: number; episode?: number; fileName: string },
) {
  const id = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO media_files
      (id, tmdb_id, imdb_id, media_type, season_number, episode_number, storage_id, object_key, file_name,
       size_bytes, quality_json, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 100, ?, 1, 1)`,
  )
    .bind(
      id,
      input.tmdbId,
      input.mediaType,
      input.season ?? null,
      input.episode ?? null,
      storageId,
      `library/${id}/${input.fileName}`,
      input.fileName,
      JSON.stringify({ resolution: '1080p', source: 'webdl' }),
    )
    .run()
  return { id, objectKey: `library/${id}/${input.fileName}` }
}

async function availability(cookie: string, mediaKeys: string) {
  const res = await apiFetch(`/api/availability?mediaKeys=${encodeURIComponent(mediaKeys)}`, { cookie })
  expect(res.status).toBe(200)
  expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  return ((await res.json()) as { items: TitleAvailability[] }).items
}

async function waitFor<T>(predicate: () => Promise<T | null>): Promise<T> {
  const deadline = Date.now() + 5_000
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value !== null) return value
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('Timed out waiting for condition')
}

describe('availability', () => {
  it('lets any member see and play what the drive holds [spec: availability/title-state]', async () => {
    stubS3()
    const instance = await configureInstance()
    const member = await signIn('availability-member', 'user')
    const film = await indexFile(instance.storage.id, { tmdbId: 550, mediaType: 'movie', fileName: 'Fight Club.mkv' })

    const items = await availability(member.cookie, 'tmdb:movie:550,tmdb:movie:13')
    expect(items.map((item) => [item.mediaKey, item.state])).toEqual([
      ['tmdb:movie:550', 'available'],
      ['tmdb:movie:13', 'none'],
    ])
    expect(items[0]?.files).toEqual([
      {
        id: film.id,
        fileName: 'Fight Club.mkv',
        sizeBytes: 100,
        quality: { resolution: '1080p', source: 'webdl' },
        seasonNumber: null,
        episodeNumber: null,
        links: { stream: `https://airkino.test/api/media-files/${film.id}/stream` },
      },
    ])

    const played = await apiFetch(items[0]?.files[0]?.links.stream ?? '', { cookie: member.cookie, redirect: 'manual' })
    expect(played.status).toBe(302)
    expect(played.headers.get('Cache-Control')).toBe('private, no-store')
    const location = new URL(played.headers.get('Location') ?? '')
    expect(`${location.origin}${decodeURIComponent(location.pathname)}`).toBe(
      `${MOCK_S3_ORIGIN}/media/${film.objectKey}`,
    )
    expect(location.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/)

    const missing = await apiFetch(`/api/media-files/${crypto.randomUUID()}/stream`, { cookie: member.cookie })
    expect(missing.status).toBe(404)
    const anonymous = await apiFetch(`/api/media-files/${film.id}/stream`)
    expect(anonymous.status).toBe(401)
    // Listing the index stays an administrator's job.
    expect((await apiFetch('/api/media-files', { cookie: member.cookie })).status).toBe(403)
  })

  it("plays a request's download while it runs for the requester, not for other members [spec: availability/play-requested-download]", async () => {
    const instance = await configureInstance()
    const requester = await signIn('availability-requester', 'user')
    const other = await signIn('availability-other', 'user')
    const { downloadId, requestId } = await fulfilRequest(instance, requester.userId)

    const [mine] = await availability(requester.cookie, 'tmdb:movie:45745')
    expect(mine).toMatchObject({
      state: 'downloading',
      requests: [{ id: requestId, status: 'approved', seasonNumber: null }],
      downloads: [
        { id: downloadId, playable: true, links: { files: `https://airkino.test/api/downloads/${downloadId}/files` } },
      ],
    })
    const files = await apiFetch(mine?.downloads[0]?.links?.files ?? '', { cookie: requester.cookie })
    expect(files.status).toBe(200)
    const stream = ((await files.json()) as { items: Array<{ links: { stream: string } }> }).items[0]?.links.stream
    const ranged = await apiFetch(stream ?? '', { cookie: requester.cookie, headers: { Range: 'bytes=20-45' } })
    expect(ranged.status).toBe(206)
    expect(new Uint8Array(await ranged.arrayBuffer())).toEqual(FILM.slice(20, 46))

    const [theirs] = await availability(other.cookie, 'tmdb:movie:45745')
    expect(theirs).toMatchObject({
      state: 'downloading',
      requests: [],
      downloads: [{ id: downloadId, playable: false, links: null }],
    })
    expect((await apiFetch(`/api/downloads/${downloadId}/files`, { cookie: other.cookie })).status).toBe(404)
    expect((await apiFetch(`/api/downloads/${downloadId}/files/1/stream`, { cookie: other.cookie })).status).toBe(404)

    const [asAdmin] = await availability(instance.admin.cookie, 'tmdb:movie:45745')
    expect(asAdmin?.downloads[0]?.playable).toBe(true)
  })

  it('gives each episode of a season its own state [spec: availability/season-episodes]', async () => {
    const instance = await configureInstance()
    const member = await signIn('availability-series', 'user')
    for (const episode of [1, 2]) {
      await indexFile(instance.storage.id, {
        tmdbId: 1399,
        mediaType: 'series',
        season: 1,
        episode,
        fileName: `Show.S01E0${episode}.mkv`,
      })
    }
    await indexFile(instance.storage.id, {
      tmdbId: 1399,
      mediaType: 'series',
      season: 2,
      episode: 1,
      fileName: 'S02E01.mkv',
    })

    const [series] = await availability(member.cookie, 'tmdb:tv:1399')
    expect(series).toMatchObject({
      kind: 'tv',
      state: 'available',
      files: [],
      seasons: [
        { seasonNumber: 1, episodeCount: 2 },
        { seasonNumber: 2, episodeCount: 1 },
      ],
    })

    const res = await apiFetch('/api/availability/series/1399/seasons/1', { cookie: member.cookie })
    expect(res.status).toBe(200)
    const season = (await res.json()) as SeasonAvailability
    expect(season).toMatchObject({
      mediaKey: 'tmdb:tv:1399',
      seasonNumber: 1,
      state: 'available',
      otherEpisodes: 'none',
    })
    expect(season.episodes.map((episode) => [episode.episodeNumber, episode.state, episode.files.length])).toEqual([
      [1, 'available', 1],
      [2, 'available', 1],
    ])
  })

  it('validates what it is asked', async () => {
    const member = await signIn('availability-validation', 'user')
    expect(
      (await apiFetch('/api/availability?mediaKeys=openlibrary:work:OL1W', { cookie: member.cookie })).status,
    ).toBe(422)
    expect((await apiFetch('/api/availability', { cookie: member.cookie })).status).toBe(422)
    const tooMany = Array.from({ length: 51 }, (_, index) => `tmdb:movie:${index + 1}`).join(',')
    expect((await apiFetch(`/api/availability?mediaKeys=${tooMany}`, { cookie: member.cookie })).status).toBe(422)
    expect((await apiFetch('/api/availability?mediaKeys=tmdb:movie:550')).status).toBe(401)
  })
})
