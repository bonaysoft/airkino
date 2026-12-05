import type { createDb } from '@server/db/client'
import { bookLibraryBooks, bookLibraryFiles, library, readingCards, storages } from '@server/db/schema'
import type { ReadingCardsRepo } from '@server/usecases/ports'
import { sql } from 'drizzle-orm'

const keptByMember = sql`EXISTS (
  SELECT 1 FROM ${library}
  WHERE ${library.mediaKey} = ${readingCards.mediaKey} AND ${library.savedAt} IS NOT NULL
)`
const heldByDrive = sql`EXISTS (
  SELECT 1 FROM ${bookLibraryBooks}
  JOIN ${bookLibraryFiles} ON ${bookLibraryFiles.bookId} = ${bookLibraryBooks.id}
  JOIN ${storages} ON ${storages.id} = ${bookLibraryFiles.storageId}
  WHERE ${bookLibraryBooks.bookKey} = ${readingCards.mediaKey}
    AND ${bookLibraryFiles.deletedAt} IS NULL AND ${storages.deletedAt} IS NULL
    AND ${storages.isEnabled} = 1
)`

export function createReadingCardsRepo(db: ReturnType<typeof createDb>): ReadingCardsRepo {
  return {
    async list(keys) {
      if (!keys.length) return []
      return db
        .select()
        .from(readingCards)
        .where(sql`${readingCards.deletedAt} IS NULL AND
        ${readingCards.mediaKey} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`)
    },
    async deleteUnsaved(mediaKey, now) {
      await db
        .update(readingCards)
        .set({ deletedAt: now, updatedAt: now })
        .where(sql`
        ${readingCards.mediaKey} = ${mediaKey} AND ${readingCards.deletedAt} IS NULL
        AND NOT ${keptByMember} AND NOT ${heldByDrive}
      `)
    },
    async deleteUnheldBooks(now) {
      await db
        .update(readingCards)
        .set({ deletedAt: now, updatedAt: now })
        .where(sql`${readingCards.deletedAt} IS NULL
          AND json_extract(${readingCards.card}, '$.kind') = 'book'
          AND NOT ${keptByMember} AND NOT ${heldByDrive}`)
    },
    async save(record, savedOnly = false) {
      const saved = sql`EXISTS (SELECT 1 FROM ${library}
        WHERE ${library.mediaKey} = ${record.mediaKey} AND ${library.savedAt} IS NOT NULL)`
      await db.run(sql`
        INSERT INTO ${readingCards} (media_key, card, retry_at, created_at, updated_at)
        SELECT ${record.mediaKey}, ${record.card ? JSON.stringify(record.card) : null}, ${record.retryAt},
          ${record.updatedAt}, ${record.updatedAt}
        WHERE ${savedOnly ? saved : sql`1`}
        ON CONFLICT (media_key) DO UPDATE SET
          card = excluded.card, retry_at = excluded.retry_at,
          updated_at = excluded.updated_at, deleted_at = NULL
        WHERE excluded.updated_at >= ${readingCards.updatedAt}
          AND (${readingCards.deletedAt} IS NULL OR excluded.updated_at >= ${readingCards.deletedAt})
      `)
    },
  }
}
