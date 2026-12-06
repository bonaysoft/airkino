// The book index (R17): books the drive holds, filled as the files of a book request's download
// are archived, and listed as Books → Library. A book can be held as an ebook, an audiobook or
// both; each member's place in each format is kept apart.

import { compareParts, placeBookFile } from '@server/domain/book-file'
import type { ArchivedFile } from '@server/domain/media-file'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import { isBookMediaKey } from '@shared/book-address'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import type {
  BookDetails,
  BookFormat,
  BookProgress,
  BookProgressInput,
  LibraryBook,
  LibraryBookDetails,
  LibraryBookFile,
} from '@shared/types'
import { getBook } from './books'
import type { Deps } from './deps'
import { type DownloadStream, openArchivedFile } from './download-streams'
import { claimMetadataRead } from './metadata-read-lease'
import type { BookLibraryBookRecord, BookLibraryFileRow, BookProgressRecord } from './ports'
import { listHeldReadingCards, readingBookCard } from './reading-cards'

/** How many unindexed book uploads one backfill run indexes. */
const BACKFILL_LIMIT = 30

export interface BookLibraryLinks {
  fileContent(fileId: string): string
  fileDownload(fileId: string): string
}

/**
 * Whether a download's media key is a book a request names: an Open Library work, or a book Open
 * Library does not know, by its ISBN-13 (`isbn:book:…`) or its Douban id (`doubanbook:book:…`).
 */
export function isBookKey(mediaKey: string): boolean {
  return isBookMediaKey(mediaKey)
}

/** The format a book download fetches, read from its category; an uncategorised one is an ebook. */
export function downloadBookFormat(category: string | null | undefined): BookFormat {
  return parseAirkinoDownloadResourceType(category) === 'audiobook' ? 'audiobook' : 'ebook'
}

/** The folder a book download's files are archived under: `Ebooks/Author/Title (Year)` or `Audiobooks/…`. */
export async function bookArchiveFolder(deps: Deps, mediaKey: string, format: BookFormat): Promise<string | null> {
  try {
    const book = await indexedBook(deps, mediaKey)
    const name = book.firstPublishYear ? `${book.title} (${book.firstPublishYear})` : book.title
    return [format === 'audiobook' ? 'Audiobooks' : 'Ebooks', book.authors[0] ?? 'Unknown Author', name].join('/')
  } catch {
    return null
  }
}

/**
 * Adds an archived file of a book download to the book index. Returns false for a file the
 * index does not hold (not a book, or a file of another kind than the request
 * asked for); indexing a file that is already indexed changes nothing.
 */
export async function indexArchivedBookFile(deps: Deps, file: ArchivedFile, now = Date.now()): Promise<boolean> {
  if (!isBookKey(file.mediaKey)) return false
  const placement = placeBookFile(file.objectKey, downloadBookFormat(file.category))
  if (!placement) return false
  const book = await indexedBook(deps, file.mediaKey, now)
  await deps.bookLibraryRepo.createFile({
    id: crypto.randomUUID(),
    bookId: book.id,
    ...placement,
    storageId: file.storageId,
    objectKey: file.objectKey,
    fileName: file.fileName,
    sizeBytes: file.sizeBytes,
    downloadId: file.downloadId,
    createdAt: now,
  })
  return true
}

/** Indexes book uploads that have no book index entry yet, such as those Open Library failed for. */
export async function backfillBookFiles(deps: Deps): Promise<{ indexed: number; failed: number }> {
  const counts = { indexed: 0, failed: 0 }
  if (await metadataCooldownUntil(deps, Date.now())) return counts
  const release = await claimMetadataRead(deps.dispatchLanesRepo, 'backfill-book-files')
  if (!release) return counts
  try {
    const files = await deps.bookLibraryRepo.listUnindexedArchivedFiles(BACKFILL_LIMIT)
    const previous = await deps.readingCardsRepo?.list(files.map(({ mediaKey }) => mediaKey))
    const retryAt = new Map(previous?.map((record) => [record.mediaKey, record.retryAt]))
    for (const file of files) {
      const now = Date.now()
      if (await metadataCooldownUntil(deps, now)) break
      if ((retryAt.get(file.mediaKey) ?? 0) > now) continue
      try {
        if (await indexArchivedBookFile(deps, file)) counts.indexed += 1
      } catch (error) {
        counts.failed += 1
        const busy = await noteMetadataBusy(deps, error, now)
        const next = now + 3_600_000
        retryAt.set(file.mediaKey, next)
        const kept = previous?.find(({ mediaKey }) => mediaKey === file.mediaKey)
        await deps.readingCardsRepo?.save({
          mediaKey: file.mediaKey,
          card: kept?.card ?? null,
          updatedAt: kept?.updatedAt ?? now,
          retryAt: next,
        })
        console.warn(
          JSON.stringify({
            event: 'book_file.backfill.failed',
            downloadId: file.downloadId,
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          }),
        )
        if (busy) break
      }
    }
    return counts
  } finally {
    await release()
  }
}

/** The indexed book a media key names; a book already indexed is read from the index, not Open Library. */
async function indexedBook(deps: Deps, mediaKey: string, now = Date.now()): Promise<BookLibraryBookRecord> {
  const known = await deps.bookLibraryRepo.findBook(mediaKey)
  if (known) return known
  const details = await getBook(deps, mediaKey)
  if (details.degraded) throw new Error('Incomplete AirMeta book record')
  const book = await deps.bookLibraryRepo.upsertBook(bookRecord(mediaKey, details), now)
  await deps.readingCardsRepo?.save({ mediaKey, card: readingBookCard(details), updatedAt: now, retryAt: 0 })
  return book
}

function bookRecord(
  mediaKey: string,
  details: BookDetails,
): Omit<BookLibraryBookRecord, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    bookKey: mediaKey,
    title: details.title,
    authors: details.authors,
    firstPublishYear: details.firstPublishYear,
    coverUrl: details.coverUrl,
    subjects: details.subjects ?? [],
  }
}

// ─── Listing ────────────────────────────────────────────────────────────────

/** Every book the drive holds, newest addition first, with the member's progress in each format. */
export async function listLibraryBooks(deps: Deps, userId: string): Promise<LibraryBook[]> {
  const [rows, progress] = await Promise.all([
    deps.bookLibraryRepo.listFiles(),
    deps.bookLibraryRepo.listProgress(userId),
  ])
  const books = groupBooks(rows, progress)
  const records = await listHeldReadingCards(
    deps,
    books.map(({ mediaKey }) => mediaKey),
  )
  return books.map((book) => {
    const card = records.get(book.mediaKey)?.card
    if (card?.kind !== 'book') return book
    const { title, authors, firstPublishYear, coverUrl, authorRefs, authorIds } = card
    return { ...book, title, authors, firstPublishYear, coverUrl, authorRefs, authorIds }
  })
}

/** A book the drive holds, with its files in reading and listening order; null when it holds none of it. */
export async function getLibraryBook(
  deps: Deps,
  userId: string,
  bookKey: string,
  links: BookLibraryLinks,
): Promise<LibraryBookDetails | null> {
  const [rows, progress] = await Promise.all([
    deps.bookLibraryRepo.listFiles(bookKey),
    deps.bookLibraryRepo.listProgress(userId, bookKey),
  ])
  const [book] = groupBooks(rows, progress)
  if (!book) return null
  return { book, files: orderFiles(rows).map((row) => toFile(row, links)) }
}

/** Opens an indexed file for the reader, the audio player or a download. */
export async function openLibraryBookFile(
  deps: Deps,
  credentialsSecret: string,
  input: { fileId: string; range?: string; method: 'GET' | 'HEAD'; download?: boolean },
): Promise<{ stream: DownloadStream; fileName: string; contentType: string }> {
  const file = await deps.bookLibraryRepo.getFile(input.fileId)
  if (!file) throw new ResourceNotFoundError('Book file not found.')
  const archived = await openArchivedFile(deps, credentialsSecret, {
    storageId: file.storageId,
    objectKey: file.objectKey,
    range: input.range,
    method: input.method,
  })
  // The reader reads an ebook with fetch, which a storage link on another origin refuses for want
  // of CORS; a download and the audio player follow the link themselves.
  const stream: DownloadStream =
    archived.kind === 'redirect' && file.format === 'ebook' && !input.download
      ? {
          kind: 'proxied',
          response: await deps.storedFileProxy.fetch(
            { url: archived.location, headers: {} },
            { method: input.method, range: input.range },
          ),
        }
      : archived
  return { stream, fileName: file.fileName, contentType: contentTypeOf(file.fileFormat) }
}

/** Records where the member is in one format of a held book. */
export async function saveBookProgress(
  deps: Deps,
  userId: string,
  bookKey: string,
  format: BookFormat,
  input: BookProgressInput,
  now = Date.now(),
): Promise<BookProgress> {
  const file = await deps.bookLibraryRepo.getFile(input.fileId)
  if (!file || file.book.bookKey !== bookKey) throw new ResourceNotFoundError('Book file not found.')
  if (file.format !== format) throw new ResourceConflictError(`The file is not part of the ${format}.`)
  const record: BookProgressRecord = {
    userId,
    bookKey,
    format,
    fileId: input.fileId,
    location: input.location,
    fraction: Math.min(1, Math.max(0, input.fraction)),
    chapter: input.chapter ?? null,
    updatedAt: now,
  }
  await deps.bookLibraryRepo.putProgress(record)
  return toProgress(record)
}

function groupBooks(rows: BookLibraryFileRow[], progress: BookProgressRecord[]): LibraryBook[] {
  const books = new Map<string, { book: BookLibraryBookRecord; rows: BookLibraryFileRow[] }>()
  for (const row of rows) {
    const entry = books.get(row.book.id)
    if (entry) entry.rows.push(row)
    else books.set(row.book.id, { book: row.book, rows: [row] })
  }
  return [...books.values()].map(({ book, rows: files }) => {
    const formats = (['ebook', 'audiobook'] as const).filter((format) => files.some((file) => file.format === format))
    return {
      mediaKey: book.bookKey,
      title: book.title,
      authors: book.authors,
      firstPublishYear: book.firstPublishYear,
      coverUrl: book.coverUrl,
      subjects: book.subjects,
      formats,
      progress: progress
        .filter((item) => item.bookKey === book.bookKey && formats.includes(item.format))
        .map(toProgress),
      addedAt: new Date(Math.max(...files.map((file) => file.createdAt))).toISOString(),
    }
  })
}

/** Ebook files first, EPUB before PDF and the rest; then the audiobook's parts in order. */
function orderFiles(rows: BookLibraryFileRow[]): BookLibraryFileRow[] {
  const ebooks = rows
    .filter((row) => row.format === 'ebook')
    .sort((a, b) => ebookRank(a.fileFormat) - ebookRank(b.fileFormat) || a.objectKey.localeCompare(b.objectKey))
  const parts = rows.filter((row) => row.format === 'audiobook').sort(compareParts)
  return [...ebooks, ...parts]
}

// Formats the browser reader opens come first, the best of them first.
const EBOOK_ORDER = ['epub', 'azw3', 'mobi', 'azw', 'fb2', 'fbz', 'pdf', 'cbz']

function ebookRank(format: string): number {
  const rank = EBOOK_ORDER.indexOf(format)
  return rank === -1 ? EBOOK_ORDER.length : rank
}

function toFile(row: BookLibraryFileRow, links: BookLibraryLinks): LibraryBookFile {
  return {
    id: row.id,
    format: row.format,
    fileFormat: row.fileFormat,
    partNumber: row.partNumber,
    title: row.title,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    contentUrl: links.fileContent(row.id),
    downloadUrl: links.fileDownload(row.id),
  }
}

function toProgress(record: BookProgressRecord): BookProgress {
  return {
    format: record.format,
    fileId: record.fileId,
    location: record.location,
    fraction: record.fraction,
    chapter: record.chapter,
    updatedAt: new Date(record.updatedAt).toISOString(),
  }
}

const CONTENT_TYPES: Record<string, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  mobi: 'application/x-mobipocket-ebook',
  azw3: 'application/vnd.amazon.ebook',
  azw: 'application/vnd.amazon.ebook',
  fb2: 'application/x-fictionbook+xml',
  fbz: 'application/x-zip-compressed-fb2',
  cbz: 'application/vnd.comicbook+zip',
  djvu: 'image/vnd.djvu',
  m4b: 'audio/mp4',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
}

function contentTypeOf(format: string): string {
  return CONTENT_TYPES[format] ?? 'application/octet-stream'
}
