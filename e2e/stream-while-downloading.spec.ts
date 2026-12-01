import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, type Page, test } from '@playwright/test'

// The real chain: the Airkino Worker with local D1 and R2, and the real agent
// built from downloader/. The torrent is a video generated here, seeded from
// loopback by downloader/internal/e2eseeder at a limited rate, so nothing
// leaves the machine and the part the player seeks to is not downloaded yet.
// Also stood in for: the indexer that lists the torrent, and an S3 storage
// that accepts the archive upload but never finishes it, so the download keeps
// running.

const VIDEO_NAME = 'airkino-stream-e2e.webm'
const VIDEO_SECONDS = 300
const PIECE_LENGTH = 256 * 1024
/** The seeder's rate: several times the video's, well short of the whole file before the seek. */
const SEED_BYTES_PER_SECOND = 768 * 1024

test.describe.configure({ timeout: 6 * 60_000 })

test('a user plays a download while it downloads and seeks to a part not downloaded yet [spec: downloads/stream-while-downloading]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-stream-e2e-'))
  const video = makeVideo(workDir)
  const seeder = await startSeeder(workDir, video)
  const outside = await startOutsideServices(video, seeder)
  let agent: ChildProcess | null = null
  const agentLog: string[] = []
  try {
    await signIn(page)
    const api = page.request
    const knaben = await api.patch('/api/indexers/builtin-knaben', {
      headers: { 'Content-Type': 'application/merge-patch+json' },
      data: { endpoint: `${outside.origin}/knaben`, enabled: true },
    })
    expect(knaben.status()).toBe(200)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Stream E2E S3',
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
      data: { description: 'Stream E2E agent', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true },
    })
    expect(downloader.status()).toBe(201)
    const downloaderId = (await downloader.json()).id as string
    const token = await api.post(`/api/downloaders/${downloaderId}/tokens`)
    expect(token.status()).toBe(201)
    const { token: agentToken, sessionUrl } = await token.json()

    agent = startAgent(workDir, sessionUrl, agentToken, agentLog)
    await expect
      .poll(async () => (await (await api.get(`/api/downloaders/${downloaderId}/health`)).json()).status, {
        timeout: 60_000,
      })
      .toBe('online')

    const search = await api.get('/api/torrents?q=airkino')
    expect(search.status()).toBe(200)
    const [candidate] = (await search.json()).items
    const detail = await api.get(`/api/torrents/${encodeURIComponent(candidate.id)}`)
    const { resourceRef } = await detail.json()
    const created = await api.post('/api/downloads', {
      headers: { 'Idempotency-Key': `stream-e2e-${Date.now()}` },
      data: { resourceRef, downloaderId },
    })
    expect(created.status(), await created.text()).toBe(201)
    const downloadId = (await created.json()).id as string

    await page.goto('/downloads')
    await page.getByRole('button', { name: /^Play / }).click()
    const player = page.locator('video')
    await expect(player).toBeVisible()
    await player.evaluate((element: HTMLVideoElement) => {
      element.muted = true
      void element.play()
    })
    // Plays within seconds once the torrent's metadata arrived.
    await expect
      .poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 60_000 })
      .toBeGreaterThan(1)

    const target = Math.floor(VIDEO_SECONDS * 0.75)
    // The video is close to a constant bitrate, so its position maps to a byte offset.
    const targetOffset = Math.floor((video.size * target) / VIDEO_SECONDS)
    const progress = (await (await api.get(`/api/downloads/${downloadId}`)).json()).progress
    test.info().annotations.push({
      type: 'seek',
      description: `to ${target}s of ${VIDEO_SECONDS}s (byte ${targetOffset}) with ${progress.downloadedBytes} of ${video.size} bytes downloaded`,
    })
    // The part sought to has not been asked of the swarm yet.
    expect(seeder.requested.has(Math.floor(targetOffset / PIECE_LENGTH))).toBe(false)
    await player.evaluate((element: HTMLVideoElement, position: number) => {
      element.currentTime = position
      void element.play()
    }, target)
    // Plays on from the new position within seconds.
    await expect
      .poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 30_000 })
      .toBeGreaterThan(target + 1)
    await expect(page.getByRole('alert')).toHaveCount(0)
  } catch (error) {
    if (agentLog.length) console.error(`--- agent log ---\n${agentLog.join('')}`)
    throw error
  } finally {
    agent?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})

async function signIn(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('airkino.language', 'en-US'))
  await page.goto('/login')
  await page.getByRole('link', { name: 'Continue with identity provider' }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

function startAgent(workDir: string, sessionUrl: string, agentToken: string, log: string[]): ChildProcess {
  const child = spawn(goBuild(workDir, './cmd/airkino-downloader'), [], {
    env: {
      ...process.env,
      UPSTREAM_URL: sessionUrl,
      AGENT_TOKEN: agentToken,
      DOWNLOAD_DIR: join(workDir, 'downloads'),
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const keep = (chunk: Buffer) => {
    log.push(chunk.toString())
    if (log.length > 400) log.shift()
  }
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  return child
}

function goBuild(workDir: string, pkg: string): string {
  const binary = join(workDir, pkg.split('/').at(-1) as string)
  const build = spawnSync('go', ['build', '-o', binary, pkg], { cwd: resolve('downloader'), encoding: 'utf8' })
  if (build.status !== 0) throw new Error(`go build ${pkg} failed: ${build.stderr}`)
  return binary
}

interface Video {
  path: string
  size: number
}

/** A VP8 WebM test card at a near-constant bitrate, with its seek index up front. */
function makeVideo(workDir: string): Video {
  const path = join(workDir, VIDEO_NAME)
  // biome-ignore format: one ffmpeg option per line
  const ffmpeg = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=426x240:rate=24,noise=alls=30:allf=t',
    '-t', String(VIDEO_SECONDS),
    '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '1000k', '-minrate', '1000k', '-maxrate', '1000k', '-g', '48',
    '-an', '-cues_to_front', '1', '-reserve_index_space', '131072',
    path,
  ], { encoding: 'utf8' })
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg failed: ${ffmpeg.error ?? ffmpeg.stderr}`)
  return { path, size: statSync(path).size }
}

interface Seeder {
  process: ChildProcess
  infoHash: string
  peer: string
  /** The pieces a peer has asked for. */
  requested: Set<number>
}

/** Seeds the video from loopback, the torrent's only peer. */
async function startSeeder(workDir: string, video: Video): Promise<Seeder> {
  const binary = goBuild(workDir, './internal/e2eseeder')
  const child = spawn(
    binary,
    ['-file', video.path, '-piece-length', String(PIECE_LENGTH), '-rate', String(SEED_BYTES_PER_SECOND)],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const requested = new Set<number>()
  const lines = createInterface({ input: child.stdout as NonNullable<typeof child.stdout> })
  const ready = new Promise<{ infoHash: string; peer: string }>((done, fail) => {
    child.once('exit', (code) => fail(new Error(`the seeder exited with ${code}`)))
    lines.on('line', (line) => {
      const event = JSON.parse(line) as { requested?: number; infoHash?: string; peer?: string }
      if (event.requested !== undefined) requested.add(event.requested)
      else if (event.infoHash && event.peer) done({ infoHash: event.infoHash, peer: event.peer })
    })
  })
  return { process: child, requested, ...(await ready) }
}

interface OutsideServices {
  origin: string
  close: () => Promise<void>
}

/**
 * The indexer that lists the torrent, and an S3 storage that takes the archive
 * upload's start but holds its parts open. Served on a public-DNS name for
 * loopback, since the Worker only fetches public names.
 */
async function startOutsideServices(video: Video, seeder: Seeder): Promise<OutsideServices> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((req, res) => void handle(req, res, video, seeder).catch(() => res.destroy()))
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://outside.localtest.me:${port}`,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

async function handle(req: IncomingMessage, res: ServerResponse, video: Video, seeder: Seeder) {
  const url = new URL(req.url ?? '/', 'http://outside')
  for await (const _ of req) {
    // Drain the body; the parts of the archive upload are never answered below.
    if (url.searchParams.has('partNumber')) break
  }
  if (url.pathname === '/knaben') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        hits: [
          {
            id: 'airkino-stream-e2e',
            title: 'Airkino Stream E2E (2026) 240p',
            hash: seeder.infoHash,
            magnetUrl: `magnet:?xt=urn:btih:${seeder.infoHash}&dn=${encodeURIComponent(VIDEO_NAME)}&x.pe=${seeder.peer}`,
            bytes: video.size,
            seeders: 1,
            peers: 1,
            categoryId: [3000000],
          },
        ],
      }),
    )
    return
  }
  if (!url.pathname.startsWith('/s3')) {
    res.writeHead(404).end()
    return
  }
  if (req.method === 'HEAD') {
    res.writeHead(200).end()
    return
  }
  if (req.method === 'POST' && url.searchParams.has('uploads')) {
    res.writeHead(200, { 'Content-Type': 'application/xml' })
    res.end('<InitiateMultipartUploadResult><UploadId>stream-e2e</UploadId></InitiateMultipartUploadResult>')
    return
  }
  if (req.method === 'PUT' && url.searchParams.has('partNumber')) return // held open: archiving never ends
  res.writeHead(200).end()
}
