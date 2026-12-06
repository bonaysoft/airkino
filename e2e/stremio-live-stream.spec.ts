import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ensurePro } from './support/pro'
import {
  addKnabenIndexer,
  makeVideo,
  type Seeder,
  signIn,
  startAgent,
  startSeeder,
  type Video,
} from './support/stream-fixtures'

// The real chain as Stremio drives it: the addon's manifest and stream list,
// then the "stream while downloading" link played in a browser <video>, through
// the Airkino Worker with local D1 and R2 and the real agent. Stood in for: the
// indexer, TMDB (which turns the IMDb id into a title, and back when the finished
// file is indexed and added to the Jellyfin library), and an S3 storage that
// takes the archive upload.

const VIDEO_NAME = 'Airkino.Stremio.E2E.2026.240p.webm'
const VIDEO_SECONDS = 300
const PIECE_LENGTH = 256 * 1024
const IMDB_ID = 'tt9900001'
const TMDB_ID = 990001

test.describe.configure({ timeout: 8 * 60_000 })

test('Stremio streams an uncached film while it downloads; once archived it is indexed, cached and in Jellyfin [spec: stremio/live-stream]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-stremio-e2e-'))
  const video = makeVideo(workDir, VIDEO_NAME, VIDEO_SECONDS)
  const seeder = await startSeeder(workDir, video, PIECE_LENGTH)
  const outside = await startOutsideServices(video, seeder)
  let agent: ChildProcess | null = null
  const agentLog: string[] = []
  let indexerId: string | undefined
  try {
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    indexerId = await addKnabenIndexer(api, `${outside.origin}/knaben`)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Stremio E2E S3',
        kind: 's3',
        endpoint: `${outside.origin}/s3`,
        bucket: 'media',
        region: 'us-east-1',
        prefix: 'library',
        forcePathStyle: true,
        isDefault: true,
        isEnabled: true,
        credentials: { accessKeyId: 'e2e-access', secretAccessKey: 'e2e-secret-key' },
      },
    })
    expect(storage.status(), await storage.text()).toBe(201)
    const downloader = await api.post('/api/downloaders', {
      data: { description: 'Stremio E2E agent', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true },
    })
    expect(downloader.status()).toBe(201)
    const downloaderId = (await downloader.json()).id as string
    const joinCode = await api.post(`/api/downloaders/${downloaderId}/join-codes`)
    const { instanceUrl, joinCode: code } = await joinCode.json()
    agent = startAgent(workDir, `${instanceUrl}#${code}`, agentLog)
    await expect
      .poll(async () => (await (await api.get(`/api/downloaders/${downloaderId}/health`)).json()).status, {
        timeout: 60_000,
      })
      .toBe('online')

    // Stremio installs the addon from the settings page's link.
    await page.goto('/settings')
    const field = page.getByLabel('Addon URL')
    await expect(field).toHaveValue(/\/stremio\/[A-Za-z0-9_-]+\/manifest\.json$/)
    const manifestUrl = await field.inputValue()
    const manifest = await api.get(manifestUrl)
    expect(await manifest.json()).toMatchObject({ types: ['movie', 'series'], idPrefixes: ['tt'] })
    const streamsUrl = manifestUrl.replace(/manifest\.json$/, `stream/movie/${IMDB_ID}.json`)

    // The film is not in the media index: the addon offers the release to stream while it downloads.
    const live = (await (await api.get(streamsUrl)).json()).streams as Array<{ name: string; url: string }>
    expect(live).toHaveLength(1)
    expect(live[0]?.name).toContain('▶ 边下边播')
    expect(outside.searched).toContain('Airkino Stremio E2E 2026')

    // Stremio's player opens the link.
    await page.setContent(`<video src="${live[0]?.url}" muted controls></video>`)
    const player = page.locator('video')
    await player.evaluate((element: HTMLVideoElement) => void element.play())
    await expect
      .poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 90_000 })
      .toBeGreaterThan(1)

    const target = Math.floor(VIDEO_SECONDS * 0.75)
    const targetOffset = Math.floor((video.size * target) / VIDEO_SECONDS)
    // The part sought to has not been asked of the swarm yet.
    expect(seeder.requested.has(Math.floor(targetOffset / PIECE_LENGTH))).toBe(false)
    await player.evaluate((element: HTMLVideoElement, position: number) => {
      element.currentTime = position
      void element.play()
    }, target)
    await expect
      .poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 30_000 })
      .toBeGreaterThan(target + 1)
    await page.goto('about:blank')
    seeder.unthrottle()

    // Once downloaded, the film is archived and indexed under its title.
    await expect
      .poll(async () => (await (await api.get(`/api/media-files?imdbId=${IMDB_ID}`)).json()).items?.length ?? 0, {
        timeout: 4 * 60_000,
        intervals: [2_000],
      })
      .toBe(1)
    const indexed = (await (await api.get(`/api/media-files?imdbId=${IMDB_ID}`)).json()).items[0]
    expect(indexed).toMatchObject({ tmdbId: TMDB_ID, mediaType: 'movie' })
    expect(outside.completedUploads).toBe(1)

    // The next request finds it cached, and plays it from the storage.
    const cached = (await (await api.get(streamsUrl)).json()).streams as Array<{ name: string; url: string }>
    expect(cached).toHaveLength(1)
    expect(cached[0]?.name).toContain('⚡ 已缓存')
    const played = await api.get(cached[0]?.url as string, { maxRedirects: 0 })
    expect(played.status()).toBe(302)
    expect(played.headers().location).toContain(`${outside.origin}/s3/media/`)

    // And it is in the Jellyfin library, seen from a Jellyfin client signed in with an app password.
    const { user } = await (await api.get('/auth/session')).json()
    const appPassword = await (await api.post('/api/app-passwords', { data: { name: 'Stremio e2e' } })).json()
    const client = 'MediaBrowser Client="Infuse", Device="e2e", DeviceId="stremio-e2e", Version="8.0"'
    const signedIn = await api.post('/jellyfin/Users/AuthenticateByName', {
      headers: { 'X-Emby-Authorization': client },
      data: { Username: user.name, Pw: appPassword.password },
    })
    expect(signedIn.status()).toBe(200)
    const session = await signedIn.json()
    const items = await api.get(`/jellyfin/Users/${session.User.Id}/Items?Recursive=true&IncludeItemTypes=Movie`, {
      headers: { 'X-Emby-Authorization': `${client}, Token="${session.AccessToken}"` },
    })
    expect(items.status()).toBe(200)
    const movies = (await items.json()).Items as Array<{ Name: string; ProviderIds: Record<string, string> }>
    expect(movies.find((movie) => movie.ProviderIds.Tmdb === String(TMDB_ID))).toMatchObject({
      Name: 'Airkino Stremio E2E',
    })
  } catch (error) {
    if (agentLog.length) console.error(`--- agent log ---\n${agentLog.join('')}`)
    throw error
  } finally {
    agent?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
    if (indexerId) await page.request.delete(`/api/indexers/${indexerId}`)
  }
})

interface OutsideServices {
  origin: string
  searched: string[]
  completedUploads: number
  close: () => Promise<void>
}

/**
 * The indexer, AirMeta's TMDB mirror and S3, on the port the e2e runner reserved
 * for them, since the Worker reads the cloud's address from its configuration. Served on a public-DNS
 * name for loopback, since the Worker only fetches public names.
 */
async function startOutsideServices(video: Video, seeder: Seeder): Promise<OutsideServices> {
  const port = Number(process.env.E2E_OUTSIDE_PORT)
  if (!Number.isInteger(port) || port <= 0) throw new Error('E2E_OUTSIDE_PORT must be set by scripts/run-e2e.mjs.')
  const sockets = new Set<Socket>()
  const state: OutsideServices = {
    origin: `http://outside.localtest.me:${port}`,
    searched: [],
    completedUploads: 0,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
  const server: Server = createServer((req, res) => void handle(req, res).catch(() => res.destroy()))
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  return state

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://outside')
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname === '/knaben') {
      const body = Buffer.concat(chunks).toString()
      state.searched.push((JSON.parse(body || '{}') as { query?: string }).query ?? url.searchParams.get('q') ?? '')
      return json(200, {
        hits: [
          {
            id: 'airkino-stremio-e2e',
            title: 'Airkino Stremio E2E 2026 1080p WEBRip',
            hash: seeder.infoHash,
            magnetUrl: `magnet:?xt=urn:btih:${seeder.infoHash}&dn=${encodeURIComponent(VIDEO_NAME)}&x.pe=${seeder.peer}`,
            bytes: video.size,
            seeders: 10,
            peers: 10,
            categoryId: [2000000],
          },
        ],
      })
    }
    if (url.pathname === '/v1/providers') {
      return json(200, { providers: [{ id: 'tmdb', name: 'TMDB', basePath: '/v1/tmdb' }] })
    }
    if (url.pathname === `/v1/tmdb/find/${IMDB_ID}`) {
      return json(200, {
        movie_results: [{ id: TMDB_ID, title: 'Airkino Stremio E2E', release_date: '2026-01-01' }],
        tv_results: [],
      })
    }
    const moviePath = `/v1/tmdb/movie/${TMDB_ID}`
    // As TMDB answers a details read that appends `external_ids`.
    const movie = {
      id: TMDB_ID,
      title: 'Airkino Stremio E2E',
      release_date: '2026-01-01',
      runtime: 5,
      external_ids: { imdb_id: IMDB_ID },
    }
    if (url.pathname === `${moviePath}/external_ids`) return json(200, { imdb_id: IMDB_ID })
    if (url.pathname === '/v1/tmdb/genre/movie/list') return json(200, { genres: [] })
    if (url.pathname === moviePath) return json(200, movie)
    if (url.pathname === '/v1/batch' && req.method === 'POST') {
      const { requests } = JSON.parse(Buffer.concat(chunks).toString()) as { requests: Array<{ path: string }> }
      return json(200, {
        responses: requests.map(({ path }) =>
          new URL(path, url).pathname === moviePath ? { status: 200, body: movie } : { status: 404, body: null },
        ),
      })
    }
    if (!url.pathname.startsWith('/s3')) return json(404, {})
    if (req.method === 'POST' && url.searchParams.has('uploads')) {
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end('<InitiateMultipartUploadResult><UploadId>stremio-e2e</UploadId></InitiateMultipartUploadResult>')
    }
    if (req.method === 'PUT' && url.searchParams.has('partNumber')) {
      res.writeHead(200, { ETag: `"part-${url.searchParams.get('partNumber')}"` })
      return res.end()
    }
    if (req.method === 'POST' && url.searchParams.has('uploadId')) {
      state.completedUploads += 1
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end('<CompleteMultipartUploadResult><ETag>"done"</ETag></CompleteMultipartUploadResult>')
    }
    res.writeHead(200).end()
  }
}
