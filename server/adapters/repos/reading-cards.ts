import type { createDb } from '@server/db/client'
import { readingCards } from '@server/db/schema'
import type { ReadingCardsRepo } from '@server/usecases/ports'
import { sql } from 'drizzle-orm'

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
    async save(record) {
      await db
        .insert(readingCards)
        .values({ ...record, createdAt: record.updatedAt })
        .onConflictDoUpdate({
          target: readingCards.mediaKey,
          setWhere: sql`excluded.updated_at >= ${readingCards.updatedAt}`,
          set: { card: record.card, retryAt: record.retryAt, updatedAt: record.updatedAt, deletedAt: null },
        })
    },
  }
}
