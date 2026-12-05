import type { createDb } from '@server/db/client'
import { bookIdentities } from '@server/db/schema'
import type { BookIdentitiesRepo } from '@server/usecases/ports'
import { sql } from 'drizzle-orm'

export function createBookIdentitiesRepo(db: ReturnType<typeof createDb>): BookIdentitiesRepo {
  return {
    async list(keys) {
      if (!keys.length) return []
      return db
        .select()
        .from(bookIdentities)
        .where(sql`${bookIdentities.deletedAt} IS NULL AND
        ${bookIdentities.mediaKey} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`)
    },
    async save(record) {
      await db
        .insert(bookIdentities)
        .values({ ...record, createdAt: record.updatedAt })
        .onConflictDoUpdate({
          target: bookIdentities.mediaKey,
          set: { ...record, deletedAt: null },
        })
    },
  }
}
