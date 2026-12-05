import type { ArchivedFile } from '@server/domain/media-file'
import type { BookDetails } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  backfillBookFiles,
  bookArchiveFolder,
  downloadBookFormat,
  getLibraryBook,
  indexArchivedBookFile,
  isBookKey,
  listLibraryBooks,
  openLibraryBookFile,
  saveBookProgress,
} from './book-files'
import type { Deps } from './deps'
import type {
  BookIdentityRecord,
  BookLibraryBookRecord,
  BookLibraryFileRecord,
  BookLibraryFileRow,
  BookLibraryRepo,
  BookProgressRecord,
  ReadingCardRecord,
} from './ports'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'

afterEach(() => vi.restoreAllMocks())
beforeEach(() => getBook.mockClear())

const BOOK_KEY = 'openlibrary:work:OL17267881W'
const links = {
  fileContent: (id: string) => `/api/book-library/files/${id}/content`,
  fileDownload: (id: string) => `/api/book-library/files/${id}/content?download=1`,
}

const getBook = vi.fn(
  async (): Promise<BookDetails> => ({
    mediaKey: BOOK_KEY,
    title: 'The Three-Body Problem',
    authors: ['Liu Cixin'],
    languages: ['eng'],
    firstPublishYear: 2008,
    coverUrl: 'https://covers/1.jpg',
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
    description: null,
    subjects: ['Science fiction'],
    covers: [],
    workKey: BOOK_KEY,
    editionKey: null,
    editions: [],
  }),
)
vi.mock('./books', () => ({ getBook: () => getBook() }))

const openArchivedFile = vi.fn(async () => ({ kind: 'redirect' as const, location: 'https://s3/file' }))
vi.mock('./download-streams', () => ({ openArchivedFile: (...args: unknown[]) => openArchivedFile(...(args as [])) }))

function archived(overrides: Partial<ArchivedFile> = {}): ArchivedFile {
  return {
    downloadId: 'download-1',
    mediaKey: BOOK_KEY,
    releaseTitle: 'The Three-Body Problem EPUB',
    infoHash: null,
    storageId: 'storage-1',
    objectKey: 'Ebooks/Liu Cixin/The Three-Body Problem (2008)/The Three-Body Problem.epub',
    fileName: 'The Three-Body Problem.epub',
    contentType: 'application/epub+zip',
    sizeBytes: 10,
    fileIdx: 0,
    category: null,
    ...overrides,
  }
}

function fakeDeps() {
  const books: BookLibraryBookRecord[] = []
  const files: BookLibraryFileRecord[] = []
  const progress: BookProgressRecord[] = []
  const unindexed: ArchivedFile[] = []
  const rows = (): BookLibraryFileRow[] =>
    files.map((file) => ({ ...file, book: books.find((item) => item.id === file.bookId) as BookLibraryBookRecord }))
  const repo: BookLibraryRepo = {
    async upsertBook(input, now) {
      const record = { ...input, id: `book-${books.length + 1}`, createdAt: now, updatedAt: now }
      books.push(record)
      return record
    },
    async findBook(key) {
      return books.find((item) => item.bookKey === key) ?? null
    },
    async createFile(record) {
      if (files.some((file) => file.objectKey === record.objectKey)) return false
      files.push(record)
      return true
    },
    async getFile(id) {
      return rows().find((row) => row.id === id) ?? null
    },
    async listFiles(bookKey) {
      return rows().filter((row) => !bookKey || row.book.bookKey === bookKey)
    },
    async listUnindexedArchivedFiles() {
      return unindexed
    },
    async listProgress(userId, bookKey) {
      return progress.filter((item) => item.userId === userId && (!bookKey || item.bookKey === bookKey))
    },
    async putProgress(record) {
      const index = progress.findIndex(
        (item) => item.userId === record.userId && item.bookKey === record.bookKey && item.format === record.format,
      )
      if (index >= 0) progress[index] = record
      else progress.push(record)
    },
  }
  return { deps: { bookLibraryRepo: repo } as unknown as Deps, books, files, progress, unindexed }
}

describe('book index', () => {
  it('names the formats a download fetches and the folders they go to', async () => {
    const { deps } = fakeDeps()
    expect(isBookKey(BOOK_KEY)).toBe(true)
    expect(isBookKey('openlibrary:edition:OL1M')).toBe(false)
    expect(isBookKey('tmdb:movie:1')).toBe(false)
    expect(downloadBookFormat('airkino:audiobook')).toBe('audiobook')
    expect(downloadBookFormat('airkino:ebook')).toBe('ebook')
    expect(downloadBookFormat(null)).toBe('ebook')
    expect(await bookArchiveFolder(deps, BOOK_KEY, 'ebook')).toBe('Ebooks/Liu Cixin/The Three-Body Problem (2008)')
    expect(await bookArchiveFolder(deps, BOOK_KEY, 'audiobook')).toBe(
      'Audiobooks/Liu Cixin/The Three-Body Problem (2008)',
    )
    getBook.mockRejectedValueOnce(new Error('down'))
    expect(await bookArchiveFolder(fakeDeps().deps, BOOK_KEY, 'ebook')).toBeNull()
  })

  it('keeps the held identity in deferred work after indexing an ISBN', async () => {
    const mediaKey = 'isbn:book:9787536692930'
    const { deps } = fakeDeps()
    const jobs: (() => Promise<void>)[] = []
    const match = vi.fn(async () => ({ openLibraryWork: 'OL17267881W', isbn13: ['9787536692930'] }))
    const cards = new Map<string, ReadingCardRecord>()
    const identities = new Map<string, BookIdentityRecord>()
    const fixture = {
      ...deps,
      defer: (job: () => Promise<void>) => jobs.push(job),
      instanceSettingsRepo: { getMany: async () => ({}) },
      bookIds: { match },
      readingCardsRepo: {
        list: async () => [...cards.values()],
        save: async (row: ReadingCardRecord) => {
          cards.set(row.mediaKey, row)
        },
      },
      bookIdentitiesRepo: {
        list: async () => [...identities.values()],
        save: async (row: BookIdentityRecord) => {
          identities.set(row.mediaKey, row)
        },
      },
    } as unknown as Deps
    await indexArchivedBookFile(fixture, archived({ mediaKey }))
    expect(match).not.toHaveBeenCalled()
    expect(jobs).toHaveLength(1)
    await jobs[0]()
    expect(cards.get(mediaKey)?.card?.title).toBe('The Three-Body Problem')
    expect(identities.get(mediaKey)?.workKey).toBe(BOOK_KEY)
    expect(match).toHaveBeenCalledTimes(1)

    await indexArchivedBookFile(fixture, archived({ mediaKey }))
    await jobs[1]()
    expect(match).toHaveBeenCalledTimes(1)
  })

  it('files an ebook and an audiobook under one book, each member with their own place [spec: books/two-formats]', async () => {
    const { deps, files } = fakeDeps()
    expect(await indexArchivedBookFile(deps, archived())).toBe(true)
    expect(
      await indexArchivedBookFile(
        deps,
        archived({ objectKey: 'Ebooks/x/book.pdf', fileName: 'book.pdf', contentType: null }),
      ),
    ).toBe(true)
    for (const name of ['02 - Three Body.mp3', '01 - The Madness Years.mp3']) {
      expect(
        await indexArchivedBookFile(
          deps,
          archived({ category: 'airkino:audiobook', objectKey: `Audiobooks/x/${name}`, fileName: name }),
        ),
      ).toBe(true)
    }
    // Indexing a file again changes nothing; a file of the other kind is left out.
    await indexArchivedBookFile(deps, archived())
    expect(await indexArchivedBookFile(deps, archived({ objectKey: 'x/cover.jpg', fileName: 'cover.jpg' }))).toBe(false)
    expect(await indexArchivedBookFile(deps, archived({ mediaKey: 'tmdb:movie:1' }))).toBe(false)
    expect(files).toHaveLength(4)
    expect(getBook).toHaveBeenCalledTimes(1)

    const [book] = await listLibraryBooks(deps, 'reader')
    expect(book).toMatchObject({
      mediaKey: BOOK_KEY,
      title: 'The Three-Body Problem',
      formats: ['ebook', 'audiobook'],
      subjects: ['Science fiction'],
      progress: [],
    })
    const details = await getLibraryBook(deps, 'reader', BOOK_KEY, links)
    expect(details?.files.map((file) => [file.format, file.fileFormat, file.title])).toEqual([
      ['ebook', 'epub', 'The Three-Body Problem'],
      ['ebook', 'pdf', 'book'],
      ['audiobook', 'mp3', 'The Madness Years'],
      ['audiobook', 'mp3', 'Three Body'],
    ])
    const [epub, , , part2] = details?.files ?? []
    expect(epub.downloadUrl).toBe(`/api/book-library/files/${epub.id}/content?download=1`)

    await saveBookProgress(deps, 'reader', BOOK_KEY, 'ebook', { fileId: epub.id, location: 'cfi', fraction: 0.4 }, 1)
    const saved = await saveBookProgress(
      deps,
      'reader',
      BOOK_KEY,
      'audiobook',
      { fileId: part2.id, location: '12', fraction: 1.5, chapter: 'Three Body' },
      2,
    )
    expect(saved).toEqual({
      format: 'audiobook',
      fileId: part2.id,
      location: '12',
      fraction: 1,
      chapter: 'Three Body',
      updatedAt: new Date(2).toISOString(),
    })
    const mine = await getLibraryBook(deps, 'reader', BOOK_KEY, links)
    expect(mine?.book.progress.map((item) => [item.format, item.chapter])).toEqual([
      ['ebook', null],
      ['audiobook', 'Three Body'],
    ])
    expect((await getLibraryBook(deps, 'other', BOOK_KEY, links))?.book.progress).toEqual([])
    expect(await getLibraryBook(deps, 'reader', 'openlibrary:work:OL1W', links)).toBeNull()

    await expect(
      saveBookProgress(deps, 'reader', BOOK_KEY, 'audiobook', { fileId: epub.id, location: '1', fraction: 0 }),
    ).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(
      saveBookProgress(deps, 'reader', 'openlibrary:work:OL1W', 'ebook', {
        fileId: epub.id,
        location: '1',
        fraction: 0,
      }),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('opens a held file with its name and kind', async () => {
    const { deps } = fakeDeps()
    await indexArchivedBookFile(deps, archived())
    const [file] = (await getLibraryBook(deps, 'reader', BOOK_KEY, links))?.files ?? []
    const opened = await openLibraryBookFile(deps, 'secret', { fileId: file.id, method: 'GET', download: true })
    expect(opened).toEqual({
      stream: { kind: 'redirect', location: 'https://s3/file' },
      fileName: 'The Three-Body Problem.epub',
      contentType: 'application/epub+zip',
    })
    await expect(openLibraryBookFile(deps, 'secret', { fileId: 'missing', method: 'GET' })).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
  })

  it('serves an ebook the reader opens through the Worker, and redirects downloads and audiobooks [spec: books/read-in-browser]', async () => {
    const { deps } = fakeDeps()
    const proxied = new Response('epub bytes', { status: 206 })
    const proxy = vi.fn(async () => proxied)
    const withProxy = { ...deps, storedFileProxy: { fetch: proxy } } as unknown as Deps
    await indexArchivedBookFile(withProxy, archived())
    const [ebook] = (await getLibraryBook(withProxy, 'reader', BOOK_KEY, links))?.files ?? []

    // The reader reads the file with fetch, which the storage's link on another origin refuses.
    const read = await openLibraryBookFile(withProxy, 'secret', { fileId: ebook.id, method: 'GET', range: 'bytes=0-9' })
    expect(read.stream).toEqual({ kind: 'proxied', response: proxied })
    expect(proxy).toHaveBeenCalledWith({ url: 'https://s3/file', headers: {} }, { method: 'GET', range: 'bytes=0-9' })

    const download = await openLibraryBookFile(withProxy, 'secret', { fileId: ebook.id, method: 'GET', download: true })
    expect(download.stream).toEqual({ kind: 'redirect', location: 'https://s3/file' })

    await indexArchivedBookFile(
      withProxy,
      archived({ category: 'airkino:audiobook', objectKey: 'Audiobooks/x/01.mp3', fileName: '01.mp3' }),
    )
    const audio = (await getLibraryBook(withProxy, 'reader', BOOK_KEY, links))?.files.find(
      (f) => f.format === 'audiobook',
    )
    expect(audio).toBeDefined()
    const listen = await openLibraryBookFile(withProxy, 'secret', { fileId: audio?.id ?? '', method: 'GET' })
    expect(listen.stream).toEqual({ kind: 'redirect', location: 'https://s3/file' })
    expect(proxy).toHaveBeenCalledOnce()
  })

  it('lists the formats the browser reader opens first, each with its kind [spec: books/read-in-browser]', async () => {
    const { deps } = fakeDeps()
    for (const name of ['book.djvu', 'book.pdf', 'book.cbz', 'book.azw3', 'book.epub', 'book.mobi']) {
      await indexArchivedBookFile(deps, archived({ objectKey: `Ebooks/x/${name}`, fileName: name }))
    }
    const files = (await getLibraryBook(deps, 'reader', BOOK_KEY, links))?.files ?? []
    expect(files.map((file) => file.fileFormat)).toEqual(['epub', 'azw3', 'mobi', 'pdf', 'cbz', 'djvu'])
    const cbz = files.find((file) => file.fileFormat === 'cbz')
    const opened = await openLibraryBookFile(deps, 'secret', { fileId: cbz?.id ?? '', method: 'GET', download: true })
    expect(opened.contentType).toBe('application/vnd.comicbook+zip')
  })

  it('backfills uploads that were not indexed and counts failures', async () => {
    const { deps, unindexed, files } = fakeDeps()
    unindexed.push(archived(), archived({ mediaKey: 'tmdb:movie:1' }), archived({ objectKey: 'x/other.epub' }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    getBook.mockRejectedValueOnce(new Error('down'))
    expect(await backfillBookFiles(deps)).toEqual({ indexed: 1, failed: 1 })
    expect(warn).toHaveBeenCalledOnce()
    expect(files).toHaveLength(1)
  })
})
