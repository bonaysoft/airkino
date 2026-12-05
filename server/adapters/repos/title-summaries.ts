import type { createDb } from '@server/db/client'
import { titleSummaries } from '@server/db/schema'
import type { TitleSummariesRepo } from '@server/usecases/ports'
import { and, eq, gte, isNull, lt, lte, or, sql } from 'drizzle-orm'

// Six bindings per row, plus the claim predicates, fit under D1's 100 per statement.
const WRITE_CHUNK = 16
const primaryKey = [titleSummaries.language, titleSummaries.isArtworkLocalized, titleSummaries.mediaKey]

export function createTitleSummariesRepo(db: ReturnType<typeof createDb>): TitleSummariesRepo {
  return {
    async list(locale, keys) {
      if (keys.length === 0) return []
      return db
        .select()
        .from(titleSummaries)
        .where(
          and(
            eq(titleSummaries.language, locale.language),
            eq(titleSummaries.isArtworkLocalized, locale.isArtworkLocalized),
            sql`${titleSummaries.mediaKey} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`,
          ),
        )
    },
    async claim(locale, keys, freshSince, now, leaseUntil) {
      const writes = []
      for (let start = 0; start < keys.length; start += WRITE_CHUNK) {
        writes.push(
          db
            .insert(titleSummaries)
            .values(
              keys.slice(start, start + WRITE_CHUNK).map((mediaKey) => ({
                ...locale,
                mediaKey,
                summary: null,
                readAt: 0,
                retryAt: leaseUntil,
              })),
            )
            .onConflictDoUpdate({
              target: primaryKey,
              set: { retryAt: leaseUntil },
              setWhere: and(
                lte(titleSummaries.retryAt, now),
                or(isNull(titleSummaries.summary), lt(titleSummaries.readAt, freshSince)),
              ),
            })
            .returning({ mediaKey: titleSummaries.mediaKey }),
        )
      }
      const [first, ...rest] = writes
      if (!first) return []
      return (await db.batch([first, ...rest])).flat().map((row) => row.mediaKey)
    },
    async save(records, leaseUntil) {
      const writes = []
      for (let start = 0; start < records.length; start += WRITE_CHUNK) {
        writes.push(
          db
            .insert(titleSummaries)
            .values(records.slice(start, start + WRITE_CHUNK))
            .onConflictDoUpdate({
              target: primaryKey,
              set: {
                summary: sql`coalesce(excluded.summary, ${titleSummaries.summary})`,
                readAt: sql`max(excluded.read_at, ${titleSummaries.readAt})`,
                retryAt: sql`excluded.retry_at`,
              },
              setWhere:
                leaseUntil === undefined
                  ? gte(sql`excluded.read_at`, titleSummaries.readAt)
                  : eq(titleSummaries.retryAt, leaseUntil),
            }),
        )
      }
      const [first, ...rest] = writes
      if (first) await db.batch([first, ...rest])
    },
  }
}
