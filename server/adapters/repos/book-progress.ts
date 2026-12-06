import type { createDb } from '@server/db/client'
import { type BookProgressRow, bookProgress } from '@server/db/schema'
import type { BookProgressRecord, BookProgressRepo } from '@server/usecases/ports'
import { and, desc, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/** Where each member is in each format of a held book. */
export function createBookProgressRepo(db: Db): BookProgressRepo {
  return {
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
