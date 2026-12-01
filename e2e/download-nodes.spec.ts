import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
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

    // The administrator adds a downloader and receives its join token.
    await page.goto('/admin/downloaders')
    await page.getByRole('button', { name: 'Add downloader' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add downloader' })
    await form.getByPlaceholder('e.g. Home NAS').fill('E2E node')
    await form.getByRole('button', { name: 'Add downloader' }).click()
    const sheet = page.getByRole('dialog', { name: 'Edit downloader' })
    const joinTokenField = sheet.getByLabel('Join token')
    await expect(joinTokenField).toHaveValue(/^http:\/\/localhost:\d+#akj_[A-Za-z0-9_-]{43}$/u)
    const joinToken = await joinTokenField.inputValue()
    await expect(sheet.getByText(`AIRKINO_JOIN='${joinToken}'`)).toBeVisible()
    await expect(sheet.getByText(/^airkino-downloader join 'http:\/\/localhost:\d+' 'akj_/u)).toBeVisible()
    await expect(form).toBeHidden()
    await sheet.getByText(/^airkino-downloader join /u).scrollIntoViewIfNeeded()
    await sheet.screenshot({ path: test.info().outputPath('join-token.png') })

    // A node started with that join token joins, and the page shows it.
    node = startAgent(workDir, joinToken, nodeLog)
    await expect(sheet.getByRole('region', { name: 'Joined node' })).toBeVisible({ timeout: 60_000 })
    await sheet.getByRole('region', { name: 'Joined node' }).scrollIntoViewIfNeeded()
    await sheet.screenshot({ path: test.info().outputPath('joined-node.png') })
    await page.keyboard.press('Escape')
    const card = page.getByRole('main').locator('[data-slot="card"]', { hasText: 'E2E node' })
    await expect(card.getByText(/^Node: /u)).toBeVisible()
    await card.getByRole('button', { name: 'Check connection' }).click()
    await expect(card.getByText('Healthy')).toBeVisible({ timeout: 30_000 })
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
