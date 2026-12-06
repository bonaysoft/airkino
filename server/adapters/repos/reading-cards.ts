import type { createDb } from '@server/db/client'
import { jfMediaFiles, jfMediaItemExternalIds, jfUserPlayback, readingCards, storages } from '@server/db/schema'
import { BOOK_ITEM_PROVIDERS, bookOfExternalId } from '@server/modules/library'
import type { ReadingCardsRepo } from '@server/usecases/ports'
import { type SQL, sql } from 'drizzle-orm'

// The media key each book provider's ids are read back as: an ebook's and an audiobook's item
// carry the same work's key.
const bookKeyOfId = sql.join(
  [
    sql`CASE ${jfMediaItemExternalIds.provider}`,
    ...BOOK_ITEM_PROVIDERS.map((provider) => {
      const prefix = bookOfExternalId({ provider, externalId: '' })?.mediaKey ?? ''
      return sql`WHEN ${provider} THEN ${prefix} || ${jfMediaItemExternalIds.externalId}`
    }),
    sql`END`,
  ],
  sql` `,
)
// A member keeps a book while it is a favourite on its ebook's or audiobook's item.
function keptByMember(mediaKey: SQL) {
  return sql`EXISTS (
    SELECT 1 FROM ${jfMediaItemExternalIds}
    JOIN ${jfUserPlayback} ON ${jfUserPlayback.itemId} = ${jfMediaItemExternalIds.itemId}
    WHERE ${bookKeyOfId} = ${mediaKey}
      AND ${jfMediaItemExternalIds.deletedAt} IS NULL AND ${jfUserPlayback.favoritedAt} IS NOT NULL
  )`
}
const heldByDrive = sql`EXISTS (
  SELECT 1 FROM ${jfMediaItemExternalIds}
  JOIN ${jfMediaFiles} ON ${jfMediaFiles.itemId} = ${jfMediaItemExternalIds.itemId}
  JOIN ${storages} ON ${storages.id} = ${jfMediaFiles.storageId}
  WHERE ${bookKeyOfId} = ${readingCards.mediaKey}
    AND ${jfMediaItemExternalIds.deletedAt} IS NULL AND ${jfMediaFiles.deletedAt} IS NULL
    AND ${storages.deletedAt} IS NULL AND ${storages.isEnabled} = 1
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
        AND NOT ${keptByMember(sql`${readingCards.mediaKey}`)} AND NOT ${heldByDrive}
      `)
    },
    async deleteUnheldBooks(now) {
      await db
        .update(readingCards)
        .set({ deletedAt: now, updatedAt: now })
        .where(sql`${readingCards.deletedAt} IS NULL
          AND json_extract(${readingCards.card}, '$.kind') = 'book'
          AND NOT ${keptByMember(sql`${readingCards.mediaKey}`)} AND NOT ${heldByDrive}`)
    },
    async save(record, savedOnly = false) {
      const saved = keptByMember(sql`${record.mediaKey}`)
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
