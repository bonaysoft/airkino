import type { createDb } from '@server/db/client'
import { type BookAnnotationRow, bookAnnotations } from '@server/db/schema'
import type { BookAnnotationRecord, BookAnnotationsRepo } from '@server/usecases/ports'
import { and, asc, eq, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createBookAnnotationsRepo(db: Db): BookAnnotationsRepo {
  const live = (userId: string, id: string) =>
    and(eq(bookAnnotations.userId, userId), eq(bookAnnotations.id, id), isNull(bookAnnotations.deletedAt))
  return {
    async list(userId, fileId) {
      const rows = await db
        .select()
        .from(bookAnnotations)
        .where(
          and(
            eq(bookAnnotations.userId, userId),
            eq(bookAnnotations.fileId, fileId),
            isNull(bookAnnotations.deletedAt),
          ),
        )
        .orderBy(asc(bookAnnotations.createdAt), asc(bookAnnotations.id))
      return rows.map(toRecord)
    },

    async get(userId, id) {
      const [row] = await db.select().from(bookAnnotations).where(live(userId, id)).limit(1)
      return row ? toRecord(row) : null
    },

    async create(record) {
      await db.insert(bookAnnotations).values(record)
    },

    async update(record) {
      await db
        .update(bookAnnotations)
        .set({ color: record.color, note: record.note, updatedAt: record.updatedAt })
        .where(live(record.userId, record.id))
    },

    async delete(userId, id, now) {
      const rows = await db
        .update(bookAnnotations)
        .set({ deletedAt: now, updatedAt: now })
        .where(live(userId, id))
        .returning({ id: bookAnnotations.id })
      return rows.length > 0
    },
  }
}

function toRecord(row: BookAnnotationRow): BookAnnotationRecord {
  return {
    id: row.id,
    userId: row.userId,
    fileId: row.fileId,
    location: row.location,
    quote: row.quote,
    color: row.color,
    note: row.note,
    chapter: row.chapter,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
