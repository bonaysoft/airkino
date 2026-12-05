import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { issueTorrentResourceRef } from '@server/security/download-resource-ref'
import type { LibraryTitles, PlayAddress, SeasonAvailability, TitleAvailability } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectNode } from './node-session'
import { seedProLicense } from './pro-license'
import { sessionCookie, sessionInsert } from './sessions'

// These tests exercise what Community limits, so they run on Pro (ADR 0010).
beforeEach(seedProLicense)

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
  connectorCredentialsSecret: CREDENTIALS_SECRET,
  downloadResourceRefSecret: RESOURCE_REF_SECRET,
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
        (id, name, email, role, disabled, issuer, subject, identity_bound_at, created_at, updated_at)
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
    sessionInsert(env.DB, userId, token),
  ])
  return { userId, cookie: await sessionCookie(token) }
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
  input: {
    tmdbId: number
    mediaType: 'movie' | 'series'
    season?: number
    episode?: number
    fileName: string
    createdAt?: number
  },
) {
  const id = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO media_files
      (id, tmdb_id, imdb_id, media_type, season_number, episode_number, storage_id, object_key, file_name,
       size_bytes, quality_json, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 100, ?, ?, 1)`,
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
      input.createdAt ?? 1,
    )
    .run()
  return { id, objectKey: `library/${id}/${input.fileName}` }
}

/** What the built-in Jellyfin catalog knows about a film or series. */
async function catalogItem(input: {
  type: 'Movie' | 'Series'
  tmdbId: number
  title: string
  genres: string[]
  rating: number
  posterPath: string
}) {
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO jf_libraries (id, name, collection_type, storage_id, created_at, updated_at)
       VALUES ('test-library', 'Test', 'movies', 'airkino', ?, ?)`,
    ).bind(now, now),
    env.DB.prepare(
      `INSERT INTO jf_media_items
        (id, library_id, type, title, sort_title, year, tmdb_id, community_rating, genres_json, poster_path,
         date_added, updated_at)
       VALUES (?, 'test-library', ?, ?, ?, 2024, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      input.type,
      input.title,
      input.title,
      input.tmdbId,
      input.rating,
      JSON.stringify(input.genres),
      input.posterPath,
      now,
      now,
    ),
  ])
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
    const stream = `https://airkino.test/api/media-files/${film.id}/stream`
    expect(items[0]?.versions).toEqual([
      {
        id: film.id,
        fileName: 'Fight Club.mkv',
        sizeBytes: 100,
        quality: { resolution: '1080p', source: 'webdl' },
        tech: { container: 'mkv', videoCodec: null, audioCodec: null, audioChannels: null, hdr: null, bitDepth: null },
        seasonNumber: null,
        episodeNumber: null,
        locations: [{ fileId: film.id, storageId: instance.storage.id, storageName: 'Media S3', links: { stream } }],
        links: { stream },
      },
    ])

    const played = await apiFetch(items[0]?.versions[0]?.links.stream ?? '', {
      cookie: member.cookie,
      redirect: 'manual',
    })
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
    // The request is the library's, so every member sees where it stands (ADR 0022).
    expect(theirs).toMatchObject({
      state: 'downloading',
      requests: [{ id: requestId, status: 'approved', seasonNumber: null }],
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
      versions: [],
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
    expect(season.episodes.map((episode) => [episode.episodeNumber, episode.state, episode.versions.length])).toEqual([
      [1, 'available', 1],
      [2, 'available', 1],
    ])
  })

  it('lists every film and series the drive holds for any member [spec: films/library-lists-drive]', async () => {
    stubS3()
    const instance = await configureInstance()
    const member = await signIn('library-member', 'user')
    const disabledRes = await apiFetch('/api/storages', {
      method: 'POST',
      cookie: instance.admin.cookie,
      body: JSON.stringify({
        name: 'Old Drive',
        kind: 's3',
        endpoint: MOCK_S3_ORIGIN,
        bucket: 'old',
        credentials: { accessKeyId: 'AKIA_OLD', secretAccessKey: 'SECRET_OLD' },
      }),
    })
    expect(disabledRes.status).toBe(201)
    const disabled = (await disabledRes.json()) as { id: string }
    await env.DB.prepare('UPDATE storages SET is_enabled = 0 WHERE id = ?').bind(disabled.id).run()

    const storageId = instance.storage.id
    await indexFile(storageId, { tmdbId: 550, mediaType: 'movie', fileName: 'Fight Club 1080p.mkv', createdAt: 10 })
    await indexFile(storageId, { tmdbId: 550, mediaType: 'movie', fileName: 'Fight Club 2160p.mkv', createdAt: 20 })
    await indexFile(storageId, {
      tmdbId: 1429,
      mediaType: 'series',
      season: 1,
      episode: 1,
      fileName: 'AoT S01E01.mkv',
      createdAt: 30,
    })
    await indexFile(storageId, {
      tmdbId: 1429,
      mediaType: 'series',
      season: 1,
      episode: 2,
      fileName: 'AoT S01E02.mkv',
      createdAt: 40,
    })
    await indexFile(storageId, { tmdbId: 603, mediaType: 'movie', fileName: 'The Matrix.mkv', createdAt: 5 })
    await indexFile(disabled.id, { tmdbId: 13, mediaType: 'movie', fileName: 'Forrest Gump.mkv', createdAt: 50 })
    await catalogItem({
      type: 'Movie',
      tmdbId: 550,
      title: 'Fight Club',
      genres: ['Drama'],
      rating: 8.44,
      posterPath: '/fc.jpg',
    })
    await catalogItem({
      type: 'Series',
      tmdbId: 1429,
      title: 'Attack on Titan',
      genres: ['Animation', 'Action'],
      rating: 8.7,
      posterPath: '/aot.jpg',
    })
    // A series item with a film's TMDB id must not describe the film.
    await catalogItem({
      type: 'Series',
      tmdbId: 603,
      title: 'Not The Matrix',
      genres: ['Drama'],
      rating: 1,
      posterPath: '/x.jpg',
    })

    const res = await apiFetch('/api/library/titles', { cookie: member.cookie })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const all = (await res.json()) as LibraryTitles
    expect(all.items.map((item) => [item.mediaKey, item.anime, item.media?.title ?? null])).toEqual([
      ['tmdb:tv:1429', true, 'Attack on Titan'],
      ['tmdb:movie:550', false, 'Fight Club'],
      ['tmdb:movie:603', false, null],
    ])
    expect(all.items[1]).toMatchObject({
      kind: 'movie',
      id: 550,
      addedAt: new Date(20).toISOString(),
      media: {
        posterUrl: 'https://image.tmdb.org/t/p/w342/fc.jpg',
        rating: 8.4,
        releaseYear: '2024',
        genres: ['Drama'],
      },
    })
    expect(all.genres).toEqual(['Action', 'Animation', 'Drama'])

    const anime = (await (
      await apiFetch('/api/library/titles?kind=anime', { cookie: member.cookie })
    ).json()) as LibraryTitles
    expect(anime.items.map((item) => item.mediaKey)).toEqual(['tmdb:tv:1429'])
    const films = (await (
      await apiFetch('/api/library/titles?kind=movie&sort=title', { cookie: member.cookie })
    ).json()) as LibraryTitles
    expect(films.items.map((item) => item.mediaKey)).toEqual(['tmdb:movie:550', 'tmdb:movie:603'])
    expect(films.genres).toEqual(['Drama'])
    const drama = (await (
      await apiFetch('/api/library/titles?genre=Drama', { cookie: member.cookie })
    ).json()) as LibraryTitles
    expect(drama.items.map((item) => item.mediaKey)).toEqual(['tmdb:movie:550'])

    expect((await apiFetch('/api/library/titles?kind=music', { cookie: member.cookie })).status).toBe(422)
    expect((await apiFetch('/api/library/titles')).status).toBe(401)
  })

  it('hands an external player a play address that works without the session [spec: title/play-address]', async () => {
    stubS3()
    const instance = await configureInstance()
    const member = await signIn('external-member', 'user')
    const film = await indexFile(instance.storage.id, { tmdbId: 550, mediaType: 'movie', fileName: 'Fight Club.mkv' })

    const created = await apiFetch(`/api/media-files/${film.id}/play-addresses`, {
      method: 'POST',
      cookie: member.cookie,
    })
    expect(created.status).toBe(201)
    expect(created.headers.get('Cache-Control')).toBe('private, no-store')
    const address = (await created.json()) as PlayAddress
    expect(address.url).toMatch(/^https:\/\/airkino\.test\/api\/play\/[^/]+\/Fight%20Club\.mkv$/)
    expect(Date.parse(address.expiresAt)).toBeGreaterThan(Date.now())

    // No cookie: the address is the credential.
    const played = await apiFetch(address.url, { redirect: 'manual' })
    expect(played.status).toBe(302)
    const location = new URL(played.headers.get('Location') ?? '')
    expect(`${location.origin}${decodeURIComponent(location.pathname)}`).toBe(
      `${MOCK_S3_ORIGIN}/media/${film.objectKey}`,
    )
    const head = await apiFetch(address.url, { method: 'HEAD', redirect: 'manual' })
    expect(head.status).toBe(302)

    const ticket = new URL(address.url).pathname.split('/')[3] ?? ''
    const tampered = `https://airkino.test/api/play/${ticket.slice(0, -2)}xx/Fight%20Club.mkv`
    expect((await apiFetch(tampered, { redirect: 'manual' })).status).toBe(404)
    expect((await apiFetch('/api/play/not-a-ticket', { redirect: 'manual' })).status).toBe(404)

    const unknown = await apiFetch(`/api/media-files/${crypto.randomUUID()}/play-addresses`, {
      method: 'POST',
      cookie: member.cookie,
    })
    expect(unknown.status).toBe(404)
    expect((await apiFetch(`/api/media-files/${film.id}/play-addresses`, { method: 'POST' })).status).toBe(401)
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
