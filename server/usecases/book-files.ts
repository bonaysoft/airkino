// The book library (R17): books the library holds, filed by the book kind as the files of a book
// request's download are archived, and listed as Books → Library. A book can be held as an ebook,
// an audiobook or both; each member's place in each format is kept apart.

import { compareParts } from '@server/domain/book-file'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type {
  BookFormat,
  BookProgress,
  BookProgressInput,
  LibraryBook,
  LibraryBookDetails,
  LibraryBookFile,
} from '@shared/types'
import type { Deps } from './deps'
import { type DownloadStream, openArchivedFile } from './download-streams'
import type { BookLibraryBookRecord, BookLibraryFileRow, BookPlace } from './ports'
import { listHeldReadingCards } from './reading-cards'

export interface BookLibraryLinks {
  fileContent(fileId: string): string
  fileDownload(fileId: string): string
}

// ─── Listing ────────────────────────────────────────────────────────────────

/** Every book the drive holds, newest addition first, with the member's progress in each format. */
export async function listLibraryBooks(deps: Deps, userId: string): Promise<LibraryBook[]> {
  const rows = await deps.bookLibraryRepo.listFiles()
  const books = groupBooks(rows, await placesOf(deps, userId, rows))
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
  const rows = await deps.bookLibraryRepo.listFiles(bookKey)
  const [book] = groupBooks(rows, await placesOf(deps, userId, rows))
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

/**
 * Records where the member is in one format of a held book: on the ebook's item or the
 * audiobook's, so each keeps its own place. A book nearly finished counts as read (Played).
 */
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
  const place: BookPlace = {
    fileId: input.fileId,
    location: input.location,
    fraction: Math.min(1, Math.max(0, input.fraction)),
    chapter: input.chapter ?? null,
  }
  await deps.memberStateRepo.savePlace(userId, file.itemId, place, place.fraction >= FINISHED_SHARE, now)
  return toProgress(format, { ...place, updatedAt: now })
}

/** Past this share of a book, it counts as read, as the cards show it. */
const FINISHED_SHARE = 0.98

type Places = Map<string, BookPlace & { updatedAt: number }>

/** The member's place in each item these files are on. */
function placesOf(deps: Deps, userId: string, rows: BookLibraryFileRow[]): Promise<Places> {
  return deps.memberStateRepo.placesOf(userId, [...new Set(rows.map((row) => row.itemId))])
}

function groupBooks(rows: BookLibraryFileRow[], places: Places): LibraryBook[] {
  const books = new Map<string, { book: BookLibraryBookRecord; rows: BookLibraryFileRow[] }>()
  for (const row of rows) {
    const entry = books.get(row.book.bookKey)
    if (entry) entry.rows.push(row)
    else books.set(row.book.bookKey, { book: row.book, rows: [row] })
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
      progress: formats.flatMap((format) => {
        const itemId = files.find((file) => file.format === format)?.itemId
        const place = itemId ? places.get(itemId) : undefined
        return place ? [toProgress(format, place)] : []
      }),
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

function toProgress(format: BookFormat, place: BookPlace & { updatedAt: number }): BookProgress {
  return {
    format,
    fileId: place.fileId,
    location: place.location,
    fraction: place.fraction,
    chapter: place.chapter,
    updatedAt: new Date(place.updatedAt).toISOString(),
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
