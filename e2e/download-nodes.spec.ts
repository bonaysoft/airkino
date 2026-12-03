import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { ensurePro } from './support/pro'
import { makeVideo, type Seeder, signIn, startAgent, startSeeder, type Video } from './support/stream-fixtures'

// The real chain: the Airkino Worker with local D1, and the real node built
// from downloader/, started with the join token the admin page shows. Stood in
// for: the indexer that lists the torrent, a loopback seeder for it, and an S3
// storage that keeps what the node uploads.

const VIDEO_NAME = 'airkino-node-e2e.webm'
const VIDEO_SECONDS = 20
const PIECE_LENGTH = 256 * 1024
const SEED_BYTES_PER_SECOND = 8 * 1024 * 1024

test.describe.configure({ timeout: 5 * 60_000 })

test('an administrator adds a downloader, a node joins with its join token and archives a torrent download [spec: nodes/join-with-code]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-node-e2e-'))
  const video = makeVideo(workDir, VIDEO_NAME, VIDEO_SECONDS)
  const seeder = await startSeeder(workDir, video, PIECE_LENGTH, SEED_BYTES_PER_SECOND)
  const outside = await startOutsideServices(video, seeder)
  let node: ChildProcess | null = null
  const nodeLog: string[] = []
  try {
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    const knaben = await api.patch('/api/indexers/builtin-knaben', {
      headers: { 'Content-Type': 'application/merge-patch+json' },
      data: { endpoint: `${outside.origin}/knaben`, enabled: true },
    })
    expect(knaben.status()).toBe(200)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Node E2E S3',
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

    // The administrator opens Add node in place and receives a join command.
    await page.goto('/admin/downloaders')
    await page.getByRole('link', { name: 'Add node' }).click()
    const panel = page.getByRole('region', { name: 'Add node' })
    const command = panel.locator('code')
    await expect(command).toContainText(/AIRKINO_JOIN='http:\/\/localhost:\d+#akj_[A-Za-z0-9_-]{43}'/u)
    const joinToken = /AIRKINO_JOIN='([^']+)'/u.exec((await command.textContent()) ?? '')?.[1] ?? ''
    await panel.getByRole('button', { name: 'Run directly' }).click()
    await expect(command).toHaveText(`AIRKINO_JOIN='${joinToken}' ./airkino-downloader`)
    await panel.getByRole('button', { name: 'Docker', exact: true }).click()
    await expect(panel.getByText('Waiting for the node to connect…')).toBeVisible()
    await panel.screenshot({ path: test.info().outputPath('join-token.png') })

    // A node started with that join token joins; the panel closes and the node shows online.
    node = startAgent(workDir, joinToken, nodeLog)
    await expect(panel).toBeHidden({ timeout: 60_000 })
    const joined = (
      (await (await api.get('/api/downloaders')).json()).items as Array<{
        kind: string
        node: { nodeName: string | null } | null
      }>
    ).find((item) => item.kind === 'airkino_agent' && item.node)
    const nodeName = joined?.node?.nodeName ?? 'Unnamed node'
    await page.getByRole('button', { name: `Edit “${nodeName}”` }).click()
    const dialog = page.getByRole('dialog', { name: 'Edit downloader' })
    await dialog.getByLabel('Name').fill('E2E node')
    await dialog.getByRole('button', { name: 'Save' }).click()
    const card = page.getByRole('article', { name: 'E2E node' })
    await expect(card.getByText('Online')).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ path: test.info().outputPath('node-connected.png') })

    const downloaders = (await (await api.get('/api/downloaders')).json()).items as Array<{
      id: string
      description: string
    }>
    const downloaderId = downloaders.find((item) => item.description === 'E2E node')?.id
    expect(downloaderId).toBeTruthy()

    // A torrent download on it finishes with its file uploaded to the storage.
    const search = await api.get('/api/torrents?q=airkino')
    expect(search.status()).toBe(200)
    const [candidate] = (await search.json()).items
    const detail = await api.get(`/api/torrents/${encodeURIComponent(candidate.id)}`)
    const { resourceRef } = await detail.json()
    const created = await api.post('/api/downloads', {
      headers: { 'Idempotency-Key': `node-e2e-${Date.now()}` },
      data: { resourceRef, downloaderId },
    })
    expect(created.status(), await created.text()).toBe(201)
    const downloadId = (await created.json()).id as string
    await expect
      .poll(async () => (await (await api.get(`/api/downloads/${downloadId}`)).json()).status, { timeout: 120_000 })
      .toBe('completed')
    const [stored] = outside.completed
    expect(stored?.key).toMatch(/^\/s3\/media\/library\/.+\.webm$/u)
    expect(stored?.bytes).toBe(video.size)
  } catch (error) {
    if (nodeLog.length) console.error(`--- node log ---\n${nodeLog.join('')}`)
    throw error
  } finally {
    node?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})

test('a user pauses a download on a node, which keeps what it downloaded, and resumes it where it stopped [spec: downloads/pause-resume]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-pause-e2e-'))
  const video = makeVideo(workDir, VIDEO_NAME, 40)
  // Slow enough that the download is still running when it is paused.
  const seeder = await startSeeder(workDir, video, PIECE_LENGTH, 256 * 1024)
  const outside = await startOutsideServices(video, seeder)
  let node: ChildProcess | null = null
  const nodeLog: string[] = []
  try {
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    const knaben = await api.patch('/api/indexers/builtin-knaben', {
      headers: { 'Content-Type': 'application/merge-patch+json' },
      data: { endpoint: `${outside.origin}/knaben`, enabled: true },
    })
    expect(knaben.status()).toBe(200)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Pause E2E S3',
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
      data: { description: 'Pause E2E node', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true },
    })
    expect(downloader.status()).toBe(201)
    const downloaderId = (await downloader.json()).id as string
    const joinCode = await api.post(`/api/downloaders/${downloaderId}/join-codes`)
    const { instanceUrl, joinCode: code } = await joinCode.json()
    node = startAgent(workDir, `${instanceUrl}#${code}`, nodeLog)
    await expect
      .poll(async () => (await (await api.get(`/api/downloaders/${downloaderId}/health`)).json()).status, {
        timeout: 60_000,
      })
      .toBe('online')

    const search = await api.get('/api/torrents?q=airkino')
    const [candidate] = (await search.json()).items
    const { resourceRef } = await (await api.get(`/api/torrents/${encodeURIComponent(candidate.id)}`)).json()
    const created = await api.post('/api/downloads', {
      headers: { 'Idempotency-Key': `pause-e2e-${Date.now()}` },
      data: { resourceRef, downloaderId },
    })
    expect(created.status(), await created.text()).toBe(201)
    const downloadId = (await created.json()).id as string
    const read = async () =>
      (await (await api.get(`/api/downloads/${downloadId}`)).json()) as {
        status: string
        progress: { downloadedBytes: number }
      }
    await expect
      .poll(async () => (await read()).progress.downloadedBytes, { timeout: 60_000 })
      .toBeGreaterThan(256 * 1024)

    // The user pauses it on the Downloads page; it shows as paused and keeps what it downloaded.
    await page.goto('/downloads')
    await page.getByRole('button', { name: /^Pause downloading / }).click()
    await expect.poll(async () => (await read()).status, { timeout: 30_000 }).toBe('paused')
    await expect(page.getByText('Paused').first()).toBeVisible()
    const kept = (await read()).progress.downloadedBytes
    expect(kept).toBeLessThan(video.size)
    await page.screenshot({ path: test.info().outputPath('paused.png') })

    // Resumed, it continues from the data the node kept, not from the start, and finishes.
    await page.getByRole('button', { name: /^Resume downloading / }).click()
    await expect.poll(async () => (await read()).status, { timeout: 30_000 }).not.toBe('paused')
    const resumed = await read()
    expect(resumed.progress.downloadedBytes).toBeGreaterThanOrEqual(kept)
    seeder.unthrottle()
    await expect.poll(async () => (await read()).status, { timeout: 120_000 }).toBe('completed')
    expect(outside.completed.at(-1)?.bytes).toBe(video.size)
  } catch (error) {
    if (nodeLog.length) console.error(`--- node log ---\n${nodeLog.join('')}`)
    throw error
  } finally {
    node?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
  }
})

interface OutsideServices {
  origin: string
  /** The objects whose multipart upload completed, with the bytes their parts carried. */
  completed: Array<{ key: string; bytes: number }>
  close: () => Promise<void>
}

/**
 * The indexer that lists the torrent, and an S3 storage that keeps the size of
 * each part and completes multipart uploads. Served on a public-DNS name for
 * loopback, since the Worker only fetches public names.
 */
async function startOutsideServices(video: Video, seeder: Seeder): Promise<OutsideServices> {
  const sockets = new Set<Socket>()
  const parts = new Map<string, Map<number, number>>()
  const completed: OutsideServices['completed'] = []
  const server: Server = createServer(
    (req, res) => void handle(req, res, video, seeder, parts, completed).catch(() => res.destroy()),
  )
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://outside.localtest.me:${port}`,
    completed,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  video: Video,
  seeder: Seeder,
  parts: Map<string, Map<number, number>>,
  completed: OutsideServices['completed'],
) {
  const url = new URL(req.url ?? '/', 'http://outside')
  let bytes = 0
  for await (const chunk of req) bytes += (chunk as Buffer).length
  if (url.pathname === '/knaben') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        hits: [
          {
            id: 'airkino-node-e2e',
            title: 'Airkino Node E2E (2026) 240p',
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
  const uploadId = url.searchParams.get('uploadId')
  if (req.method === 'POST' && url.searchParams.has('uploads')) {
    const id = `node-e2e-${parts.size + 1}`
    parts.set(id, new Map())
    res.writeHead(200, { 'Content-Type': 'application/xml' })
    res.end(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`)
    return
  }
  if (req.method === 'PUT' && uploadId && url.searchParams.has('partNumber')) {
    const partNumber = Number(url.searchParams.get('partNumber'))
    parts.get(uploadId)?.set(partNumber, bytes)
    res.writeHead(200, { ETag: `"part-${partNumber}"` }).end()
    return
  }
  if (req.method === 'POST' && uploadId) {
    const sizes = [...(parts.get(uploadId)?.values() ?? [])]
    completed.push({ key: url.pathname, bytes: sizes.reduce((sum, size) => sum + size, 0) })
    res.writeHead(200, { 'Content-Type': 'application/xml' })
    res.end(`<CompleteMultipartUploadResult><ETag>"${uploadId}"</ETag></CompleteMultipartUploadResult>`)
    return
  }
  res.writeHead(200).end()
}
