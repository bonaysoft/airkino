import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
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

// The real chain: the Airkino Worker with local D1 and R2, and the real node
// built from downloader/, joined with a join code. The torrent is a video
// generated here, seeded from loopback by downloader/internal/e2eseeder at a
// limited rate, so nothing leaves the machine and the part the player seeks
// to is not downloaded yet.
// Also stood in for: the indexer that lists the torrent, and an S3 storage
// that accepts the archive upload but never finishes it, so the download keeps
// running.

const VIDEO_NAME = 'airkino-stream-e2e.webm'
const VIDEO_SECONDS = 300
const PIECE_LENGTH = 256 * 1024

test.describe.configure({ timeout: 6 * 60_000 })

test('a user plays a download while it downloads and seeks to a part not downloaded yet [spec: downloads/stream-while-downloading]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-stream-e2e-'))
  const video = makeVideo(workDir, VIDEO_NAME, VIDEO_SECONDS)
  const seeder = await startSeeder(workDir, video, PIECE_LENGTH)
  const outside = await startOutsideServices(video, seeder)
  let agent: ChildProcess | null = null
  const agentLog: string[] = []
  let indexerId: string | undefined
  try {
    page.on('request', (request) => {
      if (request.url().endsWith('/stream')) console.log('MEDIA request', request.headers().range)
    })
    page.on('response', (response) => {
      if (response.url().endsWith('/stream'))
        console.log('MEDIA response', response.status(), response.headers()['content-range'])
    })
    page.on('requestfailed', (request) => {
      if (request.url().endsWith('/stream')) console.log('MEDIA failed', request.headers().range, request.failure())
    })
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    indexerId = await addKnabenIndexer(api, `${outside.origin}/knaben`)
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
    const joinCode = await api.post(`/api/downloaders/${downloaderId}/join-codes`)
    expect(joinCode.status()).toBe(201)
    const { instanceUrl, joinCode: code } = await joinCode.json()

    agent = startAgent(workDir, `${instanceUrl}#${code}`, agentLog)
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
    await page.getByRole('button', { name: 'Play Airkino Stream E2E 240p' }).click()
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
    console.log(
      'MEDIA final',
      await page
        .locator('video')
        .evaluate((v: HTMLVideoElement) => ({
          seeking: v.seeking,
          paused: v.paused,
          readyState: v.readyState,
          networkState: v.networkState,
          error: v.error?.message,
          buffered: Array.from({ length: v.buffered.length }, (_, i) => [v.buffered.start(i), v.buffered.end(i)]),
        }))
        .catch(() => null),
      'pieces',
      [...seeder.requested],
    )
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
