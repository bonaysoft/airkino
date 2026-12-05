import { env } from 'cloudflare:test'
import { app } from '@server/app'
import { createDeps } from '@server/composition'
import { backfillBookFiles } from '@server/usecases/book-files'
import type { BookAnnotation, BookProgress, LibraryBook, LibraryBookDetails, RequestSummary } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectNode } from './node-session'
import { sessionCookie, sessionInsert } from './sessions'

const CREDENTIALS_SECRET = '0123456789abcdef0123456789abcdef'
const RESOURCE_REF_SECRET = 'fedcba9876543210fedcba9876543210'
const MOCK_S3_ORIGIN = 'https://s3.book-index.test'
const BOOK_KEY = 'openlibrary:work:OL17267881W'
/** 王兴's 身体与命运 (2025), a book Open Library does not hold. */
const LACKING_KEY = 'isbn:book:9787309188189'

const testEnv = {
  ...env,
  connectorCredentialsSecret: CREDENTIALS_SECRET,
  downloadResourceRefSecret: RESOURCE_REF_SECRET,
}

afterEach(() => vi.unstubAllGlobals())

function apiFetch(path: string, init?: RequestInit & { cookie?: string }) {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')
  if (init?.cookie) headers.set('cookie', init.cookie)
  return app.fetch(new Request(`https://airkino.test${path}`, { ...init, headers, redirect: 'manual' }), testEnv)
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
      `${label}-${userId}@airkino.test`,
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

/** A multipart S3 endpoint and Open Library, the upstreams indexing a book touches. */
function stubUpstreams() {
  const openLibraryRequests: string[] = []
  const originalFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    if (url.pathname.endsWith('/v1/providers')) return new Response('down', { status: 503 })
    if (url.pathname === '/v1/batch') {
      // AirMeta's id map: Open Library does not hold 身体与命运.
      const { requests } = (await request.json()) as { requests: Array<{ path: string }> }
      return Response.json({
        responses: requests.map(({ path }) =>
          path === '/v1/ids/isbn/work/9787309188189'
            ? { status: 200, body: { openlibrary: null, isbn13: ['9787309188189'], title: null, author: null } }
            : { status: 404, body: null },
        ),
      })
    }
    if (url.hostname === 'www.googleapis.com' && url.searchParams.get('q') === 'isbn:9787309188189') {
      return Response.json({
        items: [
          {
            id: 'body-and-fate',
            volumeInfo: {
              title: '身体与命运',
              authors: ['王兴'],
              publishedDate: '2025-03',
              industryIdentifiers: [{ type: 'ISBN_13', identifier: '9787309188189' }],
            },
          },
        ],
      })
    }
    if (url.hostname.includes('openlibrary')) {
      openLibraryRequests.push(url.pathname)
      if (url.pathname === '/works/OL17267881W.json') {
        return Response.json({
          key: '/works/OL17267881W',
          title: 'The Three-Body Problem',
          authors: [{ author: { key: '/authors/OL7313085A' } }],
          covers: [8314135],
          first_publish_date: '2008',
          subjects: ['Science fiction', 'Fiction', 'nyt:hardcover=2014'],
        })
      }
      if (url.pathname === '/works/OL17267881W/editions.json') return Response.json({ entries: [], size: 0 })
      if (url.pathname === '/authors/OL7313085A.json') return Response.json({ name: 'Liu Cixin' })
      return new Response('not found', { status: 404 })
    }
    if (url.origin !== MOCK_S3_ORIGIN) return originalFetch(input, init)
    if (request.method === 'POST' && url.searchParams.has('uploads')) {
      return new Response(
        `<InitiateMultipartUploadResult><UploadId>up-${crypto.randomUUID()}</UploadId></InitiateMultipartUploadResult>`,
      )
    }
    if (request.method === 'PUT' && url.searchParams.has('partNumber')) {
      return new Response(null, { headers: { ETag: `"part-${url.searchParams.get('partNumber')}"` } })
    }
    if (request.method === 'POST' && url.searchParams.has('uploadId')) {
      return new Response(
        '<CompleteMultipartUploadResult><ETag>&quot;done&quot;</ETag></CompleteMultipartUploadResult>',
      )
    }
    if (request.method === 'HEAD') return new Response(null, { headers: { 'Content-Length': '6' } })
    if (request.method === 'GET' && url.pathname.includes('/Ebooks/')) {
      return new Response('EPUB', {
        status: 206,
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': 'bytes 0-3/6', 'Content-Length': '4' },
      })
    }
    return new Response('Unhandled mock S3 route', { status: 404 })
  })
  return { openLibraryRequests }
}

function nextWsMessage(ws: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WebSocket message')), 10_000)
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

/** An administrator configures a default S3 storage and a connected Airkino downloader. */
async function configureInstance() {
  const admin = await signIn('book-admin', 'admin')
  const storageRes = await apiFetch('/api/storages', {
    method: 'POST',
    cookie: admin.cookie,
    body: JSON.stringify({
      name: 'Books S3',
      kind: 's3',
      endpoint: MOCK_S3_ORIGIN,
      bucket: 'media',
      prefix: 'library',
      isDefault: true,
      credentials: { accessKeyId: 'AKIA_BOOKS', secretAccessKey: 'SECRET_BOOKS' },
    }),
  })
  expect(storageRes.status).toBe(201)
  const storage = (await storageRes.json()) as { id: string }
  const downloaderRes = await apiFetch('/api/downloaders', {
    method: 'POST',
    cookie: admin.cookie,
    body: JSON.stringify({ description: 'Agent', kind: 'airkino_agent', credentials: {}, options: {}, enabled: true }),
  })
  expect(downloaderRes.status).toBe(201)
  const downloader = (await downloaderRes.json()) as { id: string }
  const wsRes = await connectNode(apiFetch, admin.cookie, downloader.id)
  expect(wsRes.status).toBe(101)
  const ws = wsRes.webSocket as WebSocket
  ws.accept()
  const welcome = nextWsMessage(ws)
  ws.send(JSON.stringify({ type: 'worker.hello', agentVersion: '2.0.0' }))
  await welcome
  return { admin, storage, downloader, ws }
}

/**
 * A member asks for one format of the book; once approved, the release an administrator picks
 * downloads on the Airkino downloader, which archives `files` to the storage.
 */
async function archiveBook(
  instance: Awaited<ReturnType<typeof configureInstance>>,
  member: Awaited<ReturnType<typeof signIn>>,
  bookFormat: 'ebook' | 'audiobook',
  release: { title: string; hash: string; files: string[] },
  mediaKey = BOOK_KEY,
) {
  const asked = await apiFetch('/api/requests', {
    method: 'POST',
    cookie: member.cookie,
    body: JSON.stringify({ mediaKey, bookFormat }),
  })
  expect(asked.status).toBe(201)
  const request = (await asked.json()) as RequestSummary
  expect(request.bookFormat).toBe(bookFormat)
  const { cookie } = instance.admin
  expect((await apiFetch(`/api/requests/${request.id}/approval`, { method: 'PUT', cookie })).status).toBe(200)
  const assigned = nextWsMessage(instance.ws)
  const picked = await apiFetch(`/api/requests/${request.id}/fulfilment`, {
    method: 'PUT',
    cookie,
    body: JSON.stringify({ title: release.title, magnetUrl: `magnet:?xt=urn:btih:${release.hash}` }),
  })
  expect(picked.status).toBe(200)
  const assignment = JSON.parse(await assigned) as { downloadId: string; uploadToken: string }
  const downloadId = assignment.downloadId
  instance.ws.send(JSON.stringify({ type: 'task.metadata', downloadId, infoHash: release.hash, totalBytes: 12 }))
  const auth = { Authorization: `Bearer ${assignment.uploadToken}` }
  const res = await apiFetch(`/api/downloads/${downloadId}/manifest`, {
    method: 'PUT',
    headers: auth,
    body: JSON.stringify({ files: release.files.map((path, i) => ({ path, sizeBytes: 6, fileIdx: i })) }),
  })
  expect(res.status).toBe(200)
  const manifest = (await res.json()) as {
    files: Array<{ sourcePath: string; upload: { id: string; objectKey: string; parts: Array<{ url: string }> } }>
  }
  for (const { upload } of manifest.files) {
    const part = await fetch(upload.parts[0].url, { method: 'PUT', body: 'abcdef' })
    const completion = await apiFetch(`/api/downloads/${downloadId}/uploads/${upload.id}/completion`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ parts: [{ partNumber: 1, etag: part.headers.get('ETag') }] }),
    })
    expect(completion.status).toBe(201)
  }
  return { requestId: request.id, downloadId, objectKeys: manifest.files.map((file) => file.upload.objectKey) }
}

async function read<T>(cookie: string, path: string): Promise<T> {
  const res = await apiFetch(path, { cookie })
  expect(res.status).toBe(200)
  return (await res.json()) as T
}

function saveProgress(cookie: string, format: string, body: Record<string, unknown>) {
  return apiFetch(`/api/book-library/books/${encodeURIComponent(BOOK_KEY)}/progress/${format}`, {
    method: 'PUT',
    cookie,
    body: JSON.stringify(body),
  })
}

describe('book library', { timeout: 30_000 }, () => {
  it('soft-deletes the identity when the drive loses the last copy', async () => {
    stubUpstreams()
    const { admin, storage, ws } = await configureInstance()
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO book_library_books (id, book_key, title, created_at, updated_at) VALUES ('held', ?, 'Held book', 1, 1)",
        ).bind(LACKING_KEY),
        env.DB.prepare(
          "INSERT INTO book_library_files (id, book_id, format, file_format, title, storage_id, object_key, file_name, size_bytes, created_at) VALUES ('held-file', 'held', 'ebook', 'epub', 'Held book', ?, 'held.epub', 'held.epub', 1, 1)",
        ).bind(storage.id),
        env.DB.prepare(
          'INSERT INTO book_identities (media_key, retry_at, created_at, updated_at) VALUES (?, 0, 1, 1)',
        ).bind(LACKING_KEY),
      ])
      const deps = createDeps(testEnv)
      await backfillBookFiles(deps)
      expect(await deps.bookIdentitiesRepo?.list([LACKING_KEY])).toHaveLength(1)
      expect((await apiFetch(`/api/storages/${storage.id}`, { method: 'DELETE', cookie: admin.cookie })).status).toBe(
        204,
      )
      expect(await deps.bookIdentitiesRepo?.list([LACKING_KEY])).toEqual([])
      const row = await env.DB.prepare('SELECT deleted_at FROM book_identities WHERE media_key = ?')
        .bind(LACKING_KEY)
        .first()
      expect(row?.deleted_at).toEqual(expect.any(Number))
    } finally {
      ws.close()
    }
  })

  it('holds a book as an ebook and an audiobook, each with its own progress [spec: books/two-formats]', async () => {
    stubUpstreams()
    const instance = await configureInstance()
    const reader = await signIn('book-reader', 'user')
    const ebook = await archiveBook(instance, reader, 'ebook', {
      title: 'Liu Cixin - The Three-Body Problem (2014) EPUB PDF',
      hash: '4444444444444444444444444444444444444444',
      files: [
        'Three-Body/The Three-Body Problem.epub',
        'Three-Body/The Three-Body Problem.pdf',
        'Three-Body/cover.jpg',
      ],
    })
    expect(ebook.objectKeys).toEqual([
      'library/Ebooks/Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.epub',
      'library/Ebooks/Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.pdf',
    ])
    // A member may have an ebook and an audiobook request of the same book open at once.
    const audiobook = await archiveBook(instance, reader, 'audiobook', {
      title: 'Liu Cixin - The Three-Body Problem [Audiobook MP3]',
      hash: '5555555555555555555555555555555555555555',
      files: ['TBP/02 - Three Body.mp3', 'TBP/01 - The Madness Years.mp3', 'TBP/book.epub'],
    })
    expect(audiobook.objectKeys).toEqual([
      'library/Audiobooks/Liu Cixin/The Three-Body Problem (2008)/01 - The Madness Years.mp3',
      'library/Audiobooks/Liu Cixin/The Three-Body Problem (2008)/02 - Three Body.mp3',
    ])
    for (const id of [ebook.requestId, audiobook.requestId]) {
      expect((await read<{ status: string }>(reader.cookie, `/api/requests/${id}`)).status).toBe('completed')
    }

    const books = await read<{ items: LibraryBook[] }>(reader.cookie, '/api/book-library/books')
    expect(books.items).toEqual([
      expect.objectContaining({
        mediaKey: BOOK_KEY,
        title: 'The Three-Body Problem',
        authors: ['Liu Cixin'],
        firstPublishYear: 2008,
        subjects: ['Science fiction', 'Fiction'],
        formats: ['ebook', 'audiobook'],
        progress: [],
      }),
    ])
    const path = `/api/book-library/books/${encodeURIComponent(BOOK_KEY)}`
    const details = await read<LibraryBookDetails>(reader.cookie, path)
    expect(details.files.map((file) => [file.format, file.fileFormat, file.title])).toEqual([
      ['ebook', 'epub', 'The Three-Body Problem'],
      ['ebook', 'pdf', 'The Three-Body Problem'],
      ['audiobook', 'mp3', 'The Madness Years'],
      ['audiobook', 'mp3', 'Three Body'],
    ])
    const [epub, , part1, part2] = details.files

    // Reading and listening are kept apart.
    const cfi = 'epubcfi(/6/14!/4/2/10/2:0)'
    const reading = await saveProgress(reader.cookie, 'ebook', {
      fileId: epub.id,
      location: cfi,
      fraction: 0.42,
      chapter: 'Chapter 17',
    })
    expect(reading.status).toBe(200)
    expect(
      (
        await saveProgress(reader.cookie, 'audiobook', {
          fileId: part2.id,
          location: '760.5',
          fraction: 0.38,
          chapter: 'Three Body',
        })
      ).status,
    ).toBe(200)
    // A file of the other format is refused.
    expect(
      (await saveProgress(reader.cookie, 'audiobook', { fileId: epub.id, location: '1', fraction: 0.1 })).status,
    ).toBe(409)
    const progress = (await read<LibraryBookDetails>(reader.cookie, path)).book.progress
    expect(progress.map(({ updatedAt, ...rest }) => rest).sort((a, b) => a.format.localeCompare(b.format))).toEqual<
      Array<Omit<BookProgress, 'updatedAt'>>
    >([
      { format: 'audiobook', fileId: part2.id, location: '760.5', fraction: 0.38, chapter: 'Three Body' },
      { format: 'ebook', fileId: epub.id, location: cfi, fraction: 0.42, chapter: 'Chapter 17' },
    ])
    // Another member starts from the beginning.
    const other = await signIn('book-other', 'user')
    expect((await read<LibraryBookDetails>(other.cookie, path)).book.progress).toEqual([])

    // The audio player and a download follow a short-lived storage link.
    const content = await apiFetch(new URL(part1.contentUrl).pathname, { cookie: reader.cookie })
    expect(content.status).toBe(302)
    expect(content.headers.get('location')).toContain(`${MOCK_S3_ORIGIN}/media/library/Audiobooks/`)
    const download = await apiFetch(`${new URL(epub.contentUrl).pathname}?download=1`, { cookie: reader.cookie })
    expect(download.status).toBe(302)
    expect(download.headers.get('location')).toContain(`${MOCK_S3_ORIGIN}/media/library/Ebooks/`)
    // The reader fetches the ebook from the page, which a link to another origin refuses: the Worker serves it.
    const inBrowser = await apiFetch(new URL(epub.contentUrl).pathname, {
      cookie: reader.cookie,
      headers: { Range: 'bytes=0-3' },
    })
    expect(inBrowser.status).toBe(206)
    expect(inBrowser.headers.get('content-type')).toBe('application/epub+zip')
    expect(inBrowser.headers.get('content-range')).toBe('bytes 0-3/6')
    expect(await inBrowser.text()).toBe('EPUB')
    expect(epub.downloadUrl).toBe(`https://airkino.test/api/book-library/files/${epub.id}/content?download=1`)

    expect((await apiFetch('/api/book-library/books')).status).toBe(401)
    const missing = await apiFetch(`/api/book-library/books/${encodeURIComponent('openlibrary:work:OL1W')}`, {
      cookie: reader.cookie,
    })
    expect(missing.status).toBe(404)
    instance.ws.close(1000, 'done')
  })

  it("keeps each member's highlights and notes on an ebook file to themselves [spec: books/annotations-private]", async () => {
    stubUpstreams()
    const instance = await configureInstance()
    const reader = await signIn('book-annotator', 'user')
    await archiveBook(instance, reader, 'ebook', {
      title: 'Liu Cixin - The Three-Body Problem (2014) EPUB',
      hash: '6666666666666666666666666666666666666666',
      files: ['Three-Body/The Three-Body Problem.epub'],
    })
    const details = await read<LibraryBookDetails>(
      reader.cookie,
      `/api/book-library/books/${encodeURIComponent(BOOK_KEY)}`,
    )
    const epub = details.files[0]
    const annotations = `/api/book-library/files/${epub.id}/annotations`
    const created = await apiFetch(annotations, {
      method: 'POST',
      cookie: reader.cookie,
      body: JSON.stringify({
        location: 'epubcfi(/6/14!/4/2/10,/2:0,/2:24)',
        quote: 'The universe is a dark forest.',
        color: 'yellow',
        chapter: 'Chapter 17',
      }),
    })
    expect(created.status).toBe(201)
    const highlight = (await created.json()) as BookAnnotation
    expect(created.headers.get('location')).toBe(`${annotations}/${highlight.id}`)
    expect(highlight).toMatchObject({ fileId: epub.id, color: 'yellow', note: null, chapter: 'Chapter 17' })

    // A note and a new colour, as a merge patch.
    const patch = (body: unknown, type = 'application/merge-patch+json') =>
      apiFetch(`${annotations}/${highlight.id}`, {
        method: 'PATCH',
        cookie: reader.cookie,
        headers: { 'content-type': type },
        body: JSON.stringify(body),
      })
    expect((await patch({ note: 'Fermi paradox' }, 'application/json')).status).toBe(415)
    const noted = await patch({ note: '  Fermi paradox  ', color: 'blue' })
    expect(noted.status).toBe(200)
    expect(await noted.json()).toMatchObject({ note: 'Fermi paradox', color: 'blue', quote: highlight.quote })
    expect((await patch({ color: 'orange' })).status).toBe(422)

    expect((await read<{ items: BookAnnotation[] }>(reader.cookie, annotations)).items).toEqual([
      expect.objectContaining({ id: highlight.id, note: 'Fermi paradox', color: 'blue' }),
    ])

    // Another member neither sees nor changes them.
    const other = await signIn('book-annotator-other', 'user')
    expect((await read<{ items: BookAnnotation[] }>(other.cookie, annotations)).items).toEqual([])
    expect((await apiFetch(`${annotations}/${highlight.id}`, { method: 'DELETE', cookie: other.cookie })).status).toBe(
      404,
    )

    // A removed highlight leaves the list; a second delete finds nothing.
    expect((await apiFetch(`${annotations}/${highlight.id}`, { method: 'DELETE', cookie: reader.cookie })).status).toBe(
      204,
    )
    expect((await read<{ items: BookAnnotation[] }>(reader.cookie, annotations)).items).toEqual([])
    expect((await apiFetch(`${annotations}/${highlight.id}`, { method: 'DELETE', cookie: reader.cookie })).status).toBe(
      404,
    )
    const unknownFile = `/api/book-library/files/${crypto.randomUUID()}/annotations`
    expect((await apiFetch(unknownFile, { cookie: reader.cookie })).status).toBe(404)
    expect((await apiFetch(annotations)).status).toBe(401)
    instance.ws.close(1000, 'done')
  })

  it('gets, files and reads a book Open Library does not hold under its ISBN [spec: books/not-in-open-library]', async () => {
    const { openLibraryRequests } = stubUpstreams()
    const instance = await configureInstance()
    const reader = await signIn('book-lacking', 'user')
    const page = await read<{ mediaKey: string; title: string }>(
      reader.cookie,
      `/api/catalog/books/${encodeURIComponent(LACKING_KEY)}`,
    )
    expect(page).toMatchObject({ mediaKey: LACKING_KEY, title: '身体与命运' })
    const saved = await apiFetch(`/api/library/items/${encodeURIComponent(LACKING_KEY)}`, {
      method: 'PUT',
      cookie: reader.cookie,
      body: JSON.stringify({ status: 'saved' }),
    })
    expect(saved.status).toBe(200)
    const ebook = await archiveBook(
      instance,
      reader,
      'ebook',
      { title: '王兴 - 身体与命运 EPUB', hash: '7777777777777777777777777777777777777777', files: ['身体与命运.epub'] },
      LACKING_KEY,
    )
    expect(ebook.objectKeys).toEqual(['library/Ebooks/王兴/身体与命运 (2025)/身体与命运.epub'])
    const books = await read<{ items: LibraryBook[] }>(reader.cookie, '/api/book-library/books')
    expect(books.items).toContainEqual(
      expect.objectContaining({ mediaKey: LACKING_KEY, title: '身体与命运', formats: ['ebook'] }),
    )
    const path = `/api/book-library/books/${encodeURIComponent(LACKING_KEY)}`
    const [file] = (await read<LibraryBookDetails>(reader.cookie, path)).files
    const progress = await apiFetch(`${path}/progress/ebook`, {
      method: 'PUT',
      cookie: reader.cookie,
      body: JSON.stringify({ fileId: file.id, location: 'epubcfi(/6/2!/4/2:0)', fraction: 0.1 }),
    })
    expect(progress.status).toBe(200)
    // Open Library is never asked for a book AirMeta says it does not hold.
    expect(openLibraryRequests).toEqual([])
    instance.ws.close(1000, 'done')
  })

  it('refuses a format on anything but a book', async () => {
    const member = await signIn('book-format', 'user')
    const res = await apiFetch('/api/requests', {
      method: 'POST',
      cookie: member.cookie,
      body: JSON.stringify({ mediaKey: 'tmdb:movie:603', bookFormat: 'audiobook' }),
    })
    expect(res.status).toBe(422)
  })

  it('backfills book files whose indexing failed when they were archived', async () => {
    stubUpstreams()
    const instance = await configureInstance()
    const reader = await signIn('book-backfill', 'user')
    const ebook = await archiveBook(instance, reader, 'ebook', {
      title: 'The Three-Body Problem EPUB',
      hash: '6666666666666666666666666666666666666666',
      files: ['The Three-Body Problem.epub'],
    })
    await env.DB.prepare('DELETE FROM book_library_files WHERE download_id = ?').bind(ebook.downloadId).run()
    const result = await backfillBookFiles(createDeps(testEnv))
    expect(result.indexed).toBeGreaterThanOrEqual(1)
    const details = await read<LibraryBookDetails>(
      reader.cookie,
      `/api/book-library/books/${encodeURIComponent(BOOK_KEY)}`,
    )
    expect(details.files.map((file) => file.fileFormat)).toContain('epub')
    instance.ws.close(1000, 'done')
  })
})
