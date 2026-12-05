import type { createDb } from '@server/db/client'
import {
  type BookLibraryBookRow,
  type BookLibraryFileRow as BookLibraryFileTableRow,
  type BookProgressRow,
  bookLibraryBooks,
  bookLibraryFiles,
  bookProgress,
  downloads,
  downloadUploads,
  readingCards,
  storages,
} from '@server/db/schema'
import type { ArchivedFile } from '@server/domain/media-file'
import type {
  BookLibraryBookRecord,
  BookLibraryFileRecord,
  BookLibraryFileRow,
  BookLibraryRepo,
  BookProgressRecord,
} from '@server/usecases/ports'
import { and, asc, desc, eq, isNull, like, lte, or, type SQL } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createBookLibraryRepo(db: Db): BookLibraryRepo {
  return {
    async upsertBook(book, now) {
      const values = {
        title: book.title,
        authorsJson: JSON.stringify(book.authors),
        firstPublishYear: book.firstPublishYear,
        coverUrl: book.coverUrl,
        subjectsJson: JSON.stringify(book.subjects),
      }
      const [row] = await db
        .insert(bookLibraryBooks)
        .values({ id: crypto.randomUUID(), bookKey: book.bookKey, ...values, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: bookLibraryBooks.bookKey, set: { ...values, updatedAt: now } })
        .returning()
      return toBook(row)
    },

    async findBook(bookKey) {
      const [row] = await db.select().from(bookLibraryBooks).where(eq(bookLibraryBooks.bookKey, bookKey))
      return row ? toBook(row) : null
    },

    async createFile(record) {
      const rows = await db
        .insert(bookLibraryFiles)
        .values({ ...record, deletedAt: null })
        .onConflictDoNothing()
        .returning({ id: bookLibraryFiles.id })
      return rows.length > 0
    },

    async getFile(id) {
      const [row] = await files(db, eq(bookLibraryFiles.id, id))
      return row ?? null
    },

    listFiles(bookKey) {
      return files(db, bookKey ? eq(bookLibraryBooks.bookKey, bookKey) : undefined)
    },

    async listUnindexedArchivedFiles(limit) {
      const rows = await db
        .select({
          downloadId: downloads.id,
          mediaKey: downloads.resourceKey,
          specJson: downloads.specJson,
          infoHash: downloads.infoHash,
          storageId: downloadUploads.storageId,
          objectKey: downloadUploads.objectKey,
          fileName: downloadUploads.fileName,
          contentType: downloadUploads.contentType,
          sizeBytes: downloadUploads.totalBytes,
          fileIdx: downloadUploads.fileIdx,
        })
        .from(downloadUploads)
        .innerJoin(downloads, eq(downloads.id, downloadUploads.downloadId))
        .leftJoin(
          bookLibraryFiles,
          and(
            eq(bookLibraryFiles.storageId, downloadUploads.storageId),
            eq(bookLibraryFiles.objectKey, downloadUploads.objectKey),
            isNull(bookLibraryFiles.deletedAt),
          ),
        )
        .leftJoin(readingCards, and(eq(readingCards.mediaKey, downloads.resourceKey), isNull(readingCards.deletedAt)))
        .where(
          and(
            eq(downloadUploads.status, 'completed'),
            isNull(downloadUploads.deletedAt),
            eq(downloads.resourceKind, 'release'),
            or(
              like(downloads.resourceKey, 'openlibrary:work:%'),
              like(downloads.resourceKey, 'isbn:book:%'),
              like(downloads.resourceKey, 'doubanbook:book:%'),
            ),
            or(isNull(readingCards.mediaKey), lte(readingCards.retryAt, Date.now())),
            isNull(bookLibraryFiles.id),
          ),
        )
        .orderBy(asc(downloadUploads.completedAt), asc(downloadUploads.id))
        .limit(limit)
      return rows.map(({ specJson, ...row }): ArchivedFile => {
        const spec = JSON.parse(specJson) as { title?: string; category?: string }
        return { ...row, releaseTitle: spec.title ?? null, category: spec.category ?? null }
      })
    },

    async listProgress(userId, bookKey) {
      const rows = await db
        .select()
        .from(bookProgress)
        .where(and(eq(bookProgress.userId, userId), bookKey ? eq(bookProgress.bookKey, bookKey) : undefined))
        .orderBy(desc(bookProgress.updatedAt))
      return rows.map(toProgress)
    },

    async putProgress(record) {
      const { userId, bookKey, format, ...position } = record
      await db
        .insert(bookProgress)
        .values(record)
        .onConflictDoUpdate({ target: [bookProgress.userId, bookProgress.bookKey, bookProgress.format], set: position })
    },
  }
}

/** Indexed files on enabled storages, newest book first, then by format and part. */
async function files(db: Db, filter: SQL | undefined): Promise<BookLibraryFileRow[]> {
  const rows = await db
    .select({ file: bookLibraryFiles, book: bookLibraryBooks })
    .from(bookLibraryFiles)
    .innerJoin(bookLibraryBooks, eq(bookLibraryBooks.id, bookLibraryFiles.bookId))
    .innerJoin(
      storages,
      and(eq(storages.id, bookLibraryFiles.storageId), eq(storages.isEnabled, true), isNull(storages.deletedAt)),
    )
    .where(and(isNull(bookLibraryFiles.deletedAt), filter))
    .orderBy(
      desc(bookLibraryBooks.createdAt),
      asc(bookLibraryBooks.id),
      asc(bookLibraryFiles.format),
      asc(bookLibraryFiles.partNumber),
      asc(bookLibraryFiles.objectKey),
    )
  return rows.map(({ file, book }) => ({ ...toFile(file), book: toBook(book) }))
}

function toBook(row: BookLibraryBookRow): BookLibraryBookRecord {
  return {
    id: row.id,
    bookKey: row.bookKey,
    title: row.title,
    authors: parseStrings(row.authorsJson),
    firstPublishYear: row.firstPublishYear,
    coverUrl: row.coverUrl,
    subjects: parseStrings(row.subjectsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toFile(row: BookLibraryFileTableRow): BookLibraryFileRecord {
  return {
    id: row.id,
    bookId: row.bookId,
    format: row.format,
    fileFormat: row.fileFormat,
    partNumber: row.partNumber,
    title: row.title,
    storageId: row.storageId,
    objectKey: row.objectKey,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    downloadId: row.downloadId,
    createdAt: row.createdAt,
  }
}

function toProgress(row: BookProgressRow): BookProgressRecord {
  return {
    userId: row.userId,
    bookKey: row.bookKey,
    format: row.format,
    fileId: row.fileId,
    location: row.location,
    fraction: row.fraction,
    chapter: row.chapter,
    updatedAt: row.updatedAt,
  }
}

function parseStrings(json: string): string[] {
  try {
    const value = JSON.parse(json) as unknown
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}
