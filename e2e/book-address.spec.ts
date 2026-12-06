import { type ChildProcess, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { bookWork } from '../server/test-support/composed-books'
import { ensurePro } from './support/pro'
import { addKnabenIndexer, type Seeder, signIn, startAgent, startSeeder, type Video } from './support/stream-fixtures'

// Books have one clean address. 三体 is an Open Library work: every list links it at
// /books/OL17267881W, and its ISBN and Douban addresses move there. 王兴's 身体与命运 is a book Open
// Library does not hold: it has its own page at its ISBN, is saved and got there, and the real
// node built from downloader/ files its ebook into Books › Library under that ISBN. Stood in for:
// AirMeta (its id map and its Open Library and Douban Book mirrors), the indexer and S3.

const THREE_BODY = 'OL17267881W'
const THREE_BODY_ISBN = '9787536692930'
const LACKING_ISBN = '9787309188189'
const LACKING_KEY = `isbn:book:${LACKING_ISBN}`
const EBOOK_FILE = '身体与命运.epub'
const SCREENSHOTS = process.env.E2E_SCREENSHOTS ?? 'test-results/book-address'

test.describe.configure({ timeout: 6 * 60_000 })

async function shot(page: Page, name: string) {
  mkdirSync(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: `${SCREENSHOTS}/${name}.png` })
}

function d1(sql: string) {
  const result = d1Execute(sql)
  expect(result.status, result.stderr).toBe(0)
}

function d1Execute(sql: string) {
  return spawnSync(
    'pnpm',
    [
      'exec',
      'wrangler',
      'd1',
      'execute',
      'airkino',
      '--local',
      '--persist-to',
      String(process.env.E2E_PERSIST),
      '--command',
      sql,
    ],
    { encoding: 'utf8' },
  )
}

/**
 * Undoes what this spec added: the saves, the request and its download, the filed books, the
 * storage and the node. The specs after it, and this spec run again, find the store as it was
 * (an empty Books › Library, so /books opens Discover).
 */
function forgetSpecState(created: { storageId?: string; downloaderId?: string }) {
  // The Book items of both works, found by the ids the catalog keeps them under.
  const items = `SELECT item_id FROM jf_media_item_external_ids WHERE external_id IN ('${THREE_BODY}', '${LACKING_ISBN}')`
  const storage = `'${created.storageId ?? ''}'`
  const node = `'${created.downloaderId ?? ''}'`
  const result = d1Execute(
    [
      `DELETE FROM requests WHERE item_id IN (${items}) OR item_id IN (SELECT id FROM jf_media_items WHERE parent_id IN (${items}))`,
      `DELETE FROM book_annotations WHERE file_id IN (SELECT id FROM jf_media_files WHERE item_id IN (${items}) OR storage_id = ${storage})`,
      `DELETE FROM jf_media_files WHERE item_id IN (${items}) OR storage_id = ${storage}`,
      `DELETE FROM jf_media_items WHERE id IN (${items})`,
      `DELETE FROM jf_media_item_external_ids WHERE external_id IN ('${THREE_BODY}', '${LACKING_ISBN}')`,
      `DELETE FROM jobs WHERE kind = 'storage_scan' AND json_extract(payload, '$.storageId') = ${storage}`,
      `DELETE FROM download_uploads WHERE storage_id = ${storage}`,
      `DELETE FROM downloads WHERE downloader_id = ${node} OR storage_id = ${storage}`,
      `DELETE FROM downloaders WHERE id = ${node}`,
      `DELETE FROM storages WHERE id = ${storage}`,
    ].join('; '),
  )
  if (result.status !== 0) console.error(`What the spec added could not be removed: ${result.stderr}`)
}

test('books have one clean address, and a book Open Library does not know is got and read at its ISBN [spec: books/clean-address, books/not-in-open-library]', async ({
  page,
}) => {
  const workDir = mkdtempSync(join(tmpdir(), 'airkino-book-e2e-'))
  const ebook = makeEpub(workDir)
  const seeder = await startSeeder(workDir, ebook, 16 * 1024, 8 * 1024 * 1024)
  const outside = await startOutsideServices(ebook, seeder)
  let agent: ChildProcess | null = null
  const created: { storageId?: string; downloaderId?: string } = {}
  const agentLog: string[] = []
  let indexerId: string | undefined
  try {
    await signIn(page)
    await ensurePro(page)
    const api = page.request
    indexerId = await addKnabenIndexer(api, `${outside.origin}/knaben`)
    const storage = await api.post('/api/storages', {
      data: {
        name: 'Books E2E S3',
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
    const storageId = (await storage.json()).id as string
    created.storageId = storageId
    const downloader = await api.post('/api/downloaders', {
      data: { description: 'Books E2E node', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true },
    })
    expect(downloader.status()).toBe(201)
    const downloaderId = (await downloader.json()).id as string
    created.downloaderId = downloaderId
    const joinCode = await api.post(`/api/downloaders/${downloaderId}/join-codes`)
    expect(joinCode.status()).toBe(201)
    const { instanceUrl, joinCode: code } = await joinCode.json()
    agent = startAgent(workDir, `${instanceUrl}#${code}`, agentLog)
    await expect
      .poll(async () => (await (await api.get(`/api/downloaders/${downloaderId}/health`)).json()).status, {
        timeout: 60_000,
      })
      .toBe('online')

    // Books are read from this spec's mirror at once, not openlibrary.org (where this work is
    // titled 三体), whichever spec ran before.
    const work = await api.get(`/api/catalog/books/${encodeURIComponent(`openlibrary:work:${THREE_BODY}`)}`)
    expect(work.status()).toBe(200)
    expect((await work.json()).title).toBe('The Three-Body Problem')

    // 三体's ISBN and Douban addresses move to its Open Library work, in place.
    for (const address of [THREE_BODY_ISBN, 'douban-2567698']) {
      await page.goto('/books/discover')
      await page.goto(`/books/${address}`)
      await expect(page).toHaveURL(new RegExp(`/books/${THREE_BODY}$`))
      await expect(page.getByRole('heading', { level: 1, name: 'The Three-Body Problem' })).toBeVisible()
      await page.goBack()
      await expect(page).toHaveURL(/\/books\/discover$/)
    }
    // An address built from the media key is not a book's.
    await page.goto(`/books/${encodeURIComponent(`openlibrary:work:${THREE_BODY}`)}`)
    await expect(page.getByText('Media not found.')).toBeVisible()

    // Discover links 三体 at its clean address, and so does search.
    await page.goto('/books/discover')
    const discovered = page.getByRole('link', { name: /Three-Body/ }).first()
    await expect(discovered).toHaveAttribute('href', `/books/${THREE_BODY}`)
    await shot(page, 'discover')
    await discovered.click()
    await expect(page).toHaveURL(new RegExp(`/books/${THREE_BODY}$`))
    await shot(page, 'three-body-page')
    await page.getByRole('button', { name: 'Want to read', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Remove from Want to read' })).toBeVisible()

    await page
      .getByRole('button', { name: /Search movies, series, music, books/ })
      .first()
      .click()
    await page.keyboard.type('三体')
    const result = page.getByRole('option', { name: /The Three-Body Problem/ }).first()
    await expect(result).toBeVisible({ timeout: 30_000 })
    await shot(page, 'search')
    await result.click()
    await expect(page).toHaveURL(new RegExp(`/books/${THREE_BODY}$`))

    // Saved links it at its clean address.
    await page.goto('/books/saved')
    await expect(page.getByRole('link', { name: /Three-Body/ }).first()).toHaveAttribute('href', `/books/${THREE_BODY}`)
    await shot(page, 'saved')

    // A book Open Library does not hold opens at its ISBN, from what Douban Book knows of it.
    await page.goto(`/books/${LACKING_ISBN}`)
    await expect(page.getByRole('heading', { level: 1, name: '身体与命运' })).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/books/${LACKING_ISBN}$`))
    await page.getByRole('button', { name: 'Want to read', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Remove from Want to read' })).toBeVisible()
    await shot(page, 'not-in-open-library')
    await page.getByRole('button', { name: 'Request', exact: true }).click()
    await expect
      .poll(
        async () => {
          const body = await (await api.get('/api/requests?include=download&page=1&pageSize=20')).json()
          const request = body.items.find((item: { mediaKey: string }) => item.mediaKey === LACKING_KEY)
          if (request?.status === 'pending') await api.put(`/api/requests/${request.id}/approval`)
          return request?.status
        },
        { timeout: 120_000, intervals: [2_000] },
      )
      .toBe('completed')
    expect(outside.searched.some((query) => query.includes('身体与命运'))).toBe(true)
    expect(outside.objects.has(`/s3/media/library/Ebooks/王兴/身体与命运 (2025)/${EBOOK_FILE}`)).toBe(true)

    // 三体 is held as well, filed as a download would file it: its file joins the item saving it made.
    const now = Date.now()
    d1(
      [
        `INSERT INTO jf_media_items (id, library_id, type, title, sort_title, year, details, created_at, updated_at) SELECT '3b0d1e5e000000000000000000000001', (SELECT id FROM jf_libraries WHERE collection_type = 'books' AND deleted_at IS NULL LIMIT 1), 'Book', 'The Three-Body Problem', 'three-body problem', 2008, '{"genres":[],"creators":["Liu Cixin"]}', ${now}, ${now} WHERE NOT EXISTS (SELECT item_id FROM jf_media_item_external_ids WHERE provider = 'openlibrary-work' AND external_id = '${THREE_BODY}')`,
        `INSERT OR IGNORE INTO jf_media_item_external_ids (id, item_id, provider, external_id, created_at, updated_at) VALUES ('3b0d1e5e000000000000000000000003', '3b0d1e5e000000000000000000000001', 'openlibrary-work', '${THREE_BODY}', ${now}, ${now})`,
        `UPDATE jf_media_items SET added_at = ${now} WHERE id = (SELECT item_id FROM jf_media_item_external_ids WHERE provider = 'openlibrary-work' AND external_id = '${THREE_BODY}')`,
        `INSERT INTO jf_media_files (id, item_id, storage_id, remote_id, remote_path, file_name, size, container, created_at, updated_at) VALUES ('3b0d1e5e000000000000000000000002', (SELECT item_id FROM jf_media_item_external_ids WHERE provider = 'openlibrary-work' AND external_id = '${THREE_BODY}'), '${storageId}', 'library/Ebooks/Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.epub', 'library/Ebooks/Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.epub', 'The Three-Body Problem.epub', 4096, 'epub', ${now}, ${now})`,
      ].join('; '),
    )

    // Books › Library lists both, each at its own clean address, and the ebook reads in the browser.
    await page.goto('/books')
    const library = page.getByRole('region', { name: 'Library' })
    await expect(library.getByRole('link', { name: /Three-Body/ }).first()).toHaveAttribute(
      'href',
      `/books/${THREE_BODY}`,
    )
    const lacking = library.getByRole('link', { name: /身体与命运/ }).first()
    await expect(lacking).toHaveAttribute('href', `/books/${LACKING_ISBN}`)
    await shot(page, 'library')
    await lacking.click()
    await expect(page).toHaveURL(new RegExp(`/books/${LACKING_ISBN}$`))
    await page
      .getByRole('button', { name: /Read in the browser|Start reading|Continue reading/ })
      .first()
      .click()
    await expect(page).toHaveURL(new RegExp(`/books/${LACKING_ISBN}/read`))
    // foliate-js shows the book's page in a frame of its own.
    await expect
      .poll(
        async () => {
          const texts = await Promise.all(
            page
              .frames()
              .filter((frame) => frame.url().startsWith('blob:'))
              .map((frame) => frame.evaluate(() => document.body?.innerText ?? '').catch(() => '')),
          )
          return texts.join('\n')
        },
        { timeout: 30_000 },
      )
      .toContain('第一章')
    await shot(page, 'reader')
    await expect
      .poll(async () => {
        const held = await (await api.get(`/api/book-library/books/${encodeURIComponent(LACKING_KEY)}`)).json()
        return held.book.progress.length
      })
      .toBeGreaterThan(0)
  } catch (error) {
    if (agentLog.length) console.error(`--- agent log ---\n${agentLog.join('')}`)
    throw error
  } finally {
    forgetSpecState(created)
    agent?.kill('SIGKILL')
    seeder.process.kill('SIGKILL')
    await outside.close()
    rmSync(workDir, { recursive: true, force: true })
    if (indexerId) await page.request.delete(`/api/indexers/${indexerId}`)
  }
})

/** A small EPUB of 身体与命运, packed with `zip` (the mimetype first and stored). */
function makeEpub(workDir: string): Video {
  const root = join(workDir, 'epub')
  mkdirSync(join(root, 'META-INF'), { recursive: true })
  mkdirSync(join(root, 'OEBPS'), { recursive: true })
  writeFileSync(join(root, 'mimetype'), 'application/epub+zip')
  writeFileSync(
    join(root, 'META-INF/container.xml'),
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  )
  writeFileSync(
    join(root, 'OEBPS/content.opf'),
    '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">airkino-book-e2e</dc:identifier><dc:title>身体与命运</dc:title><dc:language>zh</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>',
  )
  const page = (title: string, body: string) =>
    `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body>${body}</body></html>`
  writeFileSync(
    join(root, 'OEBPS/nav.xhtml'),
    page(
      '目录',
      '<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="one.xhtml">第一章</a></li></ol></nav>',
    ),
  )
  const filler = Array.from({ length: 400 }, (_, i) => `<p>第 ${i + 1} 段：身体与命运。</p>`).join('')
  writeFileSync(join(root, 'OEBPS/one.xhtml'), page('第一章', `<h1>第一章</h1>${filler}`))
  const path = join(workDir, EBOOK_FILE)
  for (const args of [
    ['-X0', path, 'mimetype'],
    ['-Xr9', path, 'META-INF', 'OEBPS'],
  ]) {
    const zipped = spawnSync('zip', ['-q', ...args], { cwd: root, encoding: 'utf8' })
    if (zipped.status !== 0) throw new Error(`zip failed: ${zipped.error ?? zipped.stderr}`)
  }
  return { path, size: statSync(path).size }
}

interface OutsideServices {
  origin: string
  searched: string[]
  /** What the storage holds, by its path. */
  objects: Map<string, Buffer>
  close: () => Promise<void>
}

const threeBody = bookWork({
  work: THREE_BODY,
  requestedId: THREE_BODY,
  title: 'The Three-Body Problem',
  authors: [{ id: 'OL7044246A', name: 'Liu Cixin' }],
  firstPublishYear: 2008,
  isbns13: [THREE_BODY_ISBN],
  subjects: ['Science fiction'],
})

/** The indexer, composed AirMeta book endpoints and S3 on the port reserved by the runner. */
async function startOutsideServices(ebook: Video, seeder: Seeder): Promise<OutsideServices> {
  const port = Number(process.env.E2E_OUTSIDE_PORT)
  if (!Number.isInteger(port) || port <= 0) throw new Error('E2E_OUTSIDE_PORT must be set by scripts/run-e2e.mjs.')
  const sockets = new Set<Socket>()
  const parts = new Map<string, Map<number, Buffer>>()
  const state: OutsideServices = {
    origin: `http://outside.localtest.me:${port}`,
    searched: [],
    objects: new Map(),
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
    const path = decodeURIComponent(url.pathname)
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const body = Buffer.concat(chunks)
    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    if (path === '/knaben') {
      state.searched.push((JSON.parse(body.toString() || '{}') as { query?: string }).query ?? '')
      return json(200, {
        hits: [
          {
            id: 'airkino-book-e2e',
            title: '王兴 - 身体与命运 (2025) EPUB',
            hash: seeder.infoHash,
            magnetUrl: `magnet:?xt=urn:btih:${seeder.infoHash}&dn=${encodeURIComponent(EBOOK_FILE)}&x.pe=${seeder.peer}`,
            bytes: ebook.size,
            seeders: 12,
            peers: 1,
            categoryId: [9000000],
          },
        ],
      })
    }
    if (path === '/v1/providers') {
      return json(200, {
        providers: [
          { id: 'openlibrary', name: 'Open Library', basePath: '/v1/openlibrary' },
          { id: 'doubanbook', name: 'Douban Book', basePath: '/v1/doubanbook' },
          { id: 'googlebooks', name: 'Google Books', basePath: '/v1/googlebooks' },
        ],
      })
    }
    if (path === '/v1/batch') {
      const { requests } = JSON.parse(body.toString() || '{}') as { requests?: unknown[] }
      return json(200, { responses: (requests ?? []).map(() => ({ status: 404, body: null })) })
    }
    if (path.startsWith('/v1/books/works/')) {
      const id = path.slice('/v1/books/works/'.length)
      if ([THREE_BODY, `isbn:${THREE_BODY_ISBN}`, 'douban:2567698'].includes(id)) {
        return json(200, { ...threeBody, requestedId: id })
      }
      if (id === `isbn:${LACKING_ISBN}`) {
        return json(
          200,
          bookWork({
            work: null,
            requestedId: id,
            title: '身体与命运',
            authors: [{ id: null, name: '王兴' }],
            publisher: '复旦大学出版社',
            firstPublishYear: 2025,
            isbns13: [LACKING_ISBN],
            description: '一部关于身体与命运的历史。',
          }),
        )
      }
      return json(404, {})
    }
    if (
      path === '/v1/books/search' ||
      path.startsWith('/v1/books/charts/') ||
      path.startsWith('/v1/books/subjects/') ||
      path.endsWith('/works')
    ) {
      const query = `${url.searchParams.get('q') ?? ''} ${url.searchParams.get('author') ?? ''}`
      const found = path !== '/v1/books/search' || /三体|Three|Liu/i.test(query)
      return json(200, {
        items: found ? [threeBody] : [],
        pagination: {
          page: Number(url.searchParams.get('page') ?? 1),
          pageSize: Number(url.searchParams.get('pageSize') ?? 20),
          total: Number(found),
          totalPages: Number(found),
        },
      })
    }
    if (path.startsWith('/v1/')) return json(404, {})
    if (!path.startsWith('/s3')) return json(404, {})

    // S3, path style: multipart uploads are kept, and stored objects are served with ranges.
    if (req.method === 'POST' && url.searchParams.has('uploads')) {
      const uploadId = `book-${parts.size + 1}`
      parts.set(uploadId, new Map())
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end(`<InitiateMultipartUploadResult><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`)
    }
    if (req.method === 'PUT' && url.searchParams.has('partNumber')) {
      parts.get(url.searchParams.get('uploadId') ?? '')?.set(Number(url.searchParams.get('partNumber')), body)
      res.writeHead(200, { ETag: `"part-${url.searchParams.get('partNumber')}"` })
      return res.end()
    }
    if (req.method === 'POST' && url.searchParams.has('uploadId')) {
      const uploaded = parts.get(url.searchParams.get('uploadId') ?? '') ?? new Map<number, Buffer>()
      state.objects.set(path, Buffer.concat([...uploaded.entries()].sort(([a], [b]) => a - b).map(([, part]) => part)))
      res.writeHead(200, { 'Content-Type': 'application/xml' })
      return res.end('<CompleteMultipartUploadResult><ETag>"done"</ETag></CompleteMultipartUploadResult>')
    }
    const object = state.objects.get(path)
    if (!object) return res.writeHead(404).end()
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    const headers = { 'Content-Type': 'application/epub+zip', 'Accept-Ranges': 'bytes' }
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...headers, 'Content-Length': String(object.length) })
      return res.end()
    }
    if (range) {
      const start = Number(range[1] || 0)
      const end = range[2] ? Math.min(Number(range[2]), object.length - 1) : object.length - 1
      res.writeHead(206, {
        ...headers,
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${object.length}`,
      })
      return res.end(object.subarray(start, end + 1))
    }
    res.writeHead(200, { ...headers, 'Content-Length': String(object.length) })
    return res.end(object)
  }
}
