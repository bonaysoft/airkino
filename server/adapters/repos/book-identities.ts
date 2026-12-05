import type { createDb } from '@server/db/client'
import { bookIdentities, bookLibraryBooks, bookLibraryFiles, storages } from '@server/db/schema'
import type { BookIdentitiesRepo } from '@server/usecases/ports'
import { type SQL, sql } from 'drizzle-orm'

function hasHeldFile(mediaKey: string | SQL) {
  return sql`EXISTS (
    SELECT 1 FROM ${bookLibraryBooks}
    JOIN ${bookLibraryFiles} ON ${bookLibraryFiles.bookId} = ${bookLibraryBooks.id}
    JOIN ${storages} ON ${storages.id} = ${bookLibraryFiles.storageId}
    WHERE ${bookLibraryBooks.bookKey} = ${mediaKey}
      AND ${bookLibraryFiles.deletedAt} IS NULL AND ${storages.deletedAt} IS NULL
      AND ${storages.isEnabled} = 1
  )`
}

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
    async deleteUnheld(now) {
      await db
        .update(bookIdentities)
        .set({ deletedAt: now, updatedAt: now })
        .where(sql`
        ${bookIdentities.deletedAt} IS NULL AND NOT ${hasHeldFile(sql`${bookIdentities.mediaKey}`)}
      `)
    },
    async save(record) {
      await db.run(sql`
        INSERT INTO ${bookIdentities} (media_key, work_key, douban_author_ids, retry_at, created_at, updated_at)
        SELECT ${record.mediaKey}, ${record.workKey}, ${record.doubanAuthorIds === null ? null : JSON.stringify(record.doubanAuthorIds)},
          ${record.retryAt}, ${record.updatedAt}, ${record.updatedAt}
        WHERE ${hasHeldFile(record.mediaKey)}
        ON CONFLICT (media_key) DO UPDATE SET
          work_key = excluded.work_key, douban_author_ids = excluded.douban_author_ids,
          retry_at = excluded.retry_at, updated_at = excluded.updated_at, deleted_at = NULL
        WHERE excluded.updated_at >= ${bookIdentities.updatedAt}
      `)
    },
  }
}
