import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

// The real chain: the Airkino Worker with local D1 and R2, the real agent built
// from downloader/, and the public Sintel torrent (Blender Foundation, CC BY)
// fetched from its swarm and web seed. Only services outside the project are
// stood in for: the indexer that lists Sintel, and an S3 storage that accepts
// the archive upload but never finishes it, so the download keeps running.

const SINTEL_INFO_HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'
const SINTEL_MAGNET =
  `magnet:?xt=urn:btih:${SINTEL_INFO_HASH}&dn=Sintel` +
  '&tr=udp%3A%2F%2Fexplodie.org%3A6969&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337' +
  '&tr=wss%3A%2F%2Ftracker.openwebtorrent.com&tr=wss%3A%2F%2Ftracker.btorrent.xyz' +
  '&ws=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2F&xs=https%3A%2F%2Fwebtorrent.io%2Ftorrents%2Fsintel.torrent'

test.describe.configure({ timeout: 6 * 60_000 })

test('a user plays a download while it downloads and seeks to a part not downloaded yet [spec: downloads/stream-while-downloading]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-stream-e2e-'))
  const outside = await startOutsideServices()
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

    const search = await api.get('/api/torrents?q=Sintel')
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
    const video = page.locator('video')
    await expect(video).toBeVisible()
    await video.evaluate((element: HTMLVideoElement) => {
      element.muted = true
      void element.play()
    })
    // Plays within seconds once the torrent's metadata arrived.
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 120_000 })
      .toBeGreaterThan(1)

    const progress = (await (await api.get(`/api/downloads/${downloadId}`)).json()).progress
    const duration = await video.evaluate((element: HTMLVideoElement) => element.duration)
    const target = Math.floor(duration * 0.75)
    test.info().annotations.push({
      type: 'seek',
      description: `to ${target}s of ${Math.round(duration)}s with ${progress.downloadedBytes} of ${progress.totalBytes} bytes downloaded`,
    })
    await video.evaluate((element: HTMLVideoElement, position: number) => {
      element.currentTime = position
      void element.play()
    }, target)
    // Plays on from the new position within seconds.
    await expect
      .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 30_000 })
      .toBeGreaterThan(target + 1)
    await expect(page.getByRole('alert')).toHaveCount(0)
  } catch (error) {
    if (agentLog.length) console.error(`--- agent log ---\n${agentLog.join('')}`)
    throw error
  } finally {
    agent?.kill('SIGKILL')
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
  const binary = join(workDir, 'airkino-downloader')
  const build = spawnSync('go', ['build', '-o', binary, './cmd/airkino-downloader'], {
    cwd: resolve('downloader'),
    encoding: 'utf8',
  })
  if (build.status !== 0) throw new Error(`go build failed: ${build.stderr}`)
  const child = spawn(binary, [], {
    env: {
      ...process.env,
      UPSTREAM_URL: sessionUrl,
      AGENT_TOKEN: agentToken,
      DOWNLOAD_DIR: join(workDir, 'downloads'),
      LOG_LEVEL: 'debug',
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

/**
 * The indexer that lists Sintel, and an S3 storage that takes the archive
 * upload's start but holds its parts open. Served on a public-DNS name for
 * loopback, since the Worker only fetches public names.
 */
async function startOutsideServices(): Promise<{ origin: string; close: () => Promise<void> }> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((req, res) => void handle(req, res))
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

async function handle(req: IncomingMessage, res: ServerResponse) {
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
            id: 'sintel',
            title: 'Sintel (2010) 1080p',
            hash: SINTEL_INFO_HASH,
            magnetUrl: SINTEL_MAGNET,
            bytes: 129_302_391,
            seeders: 100,
            peers: 100,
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
