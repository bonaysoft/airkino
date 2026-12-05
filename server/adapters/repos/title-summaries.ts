import type { createDb } from '@server/db/client'
import { titleSummaries } from '@server/db/schema'
import type { TitleSummariesRepo } from '@server/usecases/ports'
import { and, eq, sql } from 'drizzle-orm'

// Five bindings per row, below D1's 100 bindings per statement.
const WRITE_CHUNK = 20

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
    async save(records) {
      const writes = []
      for (let start = 0; start < records.length; start += WRITE_CHUNK) {
        writes.push(
          db
            .insert(titleSummaries)
            .values(records.slice(start, start + WRITE_CHUNK))
            .onConflictDoUpdate({
              target: [titleSummaries.language, titleSummaries.isArtworkLocalized, titleSummaries.mediaKey],
              set: { summary: sql`excluded.summary`, readAt: sql`excluded.read_at` },
              setWhere: sql`excluded.read_at >= ${titleSummaries.readAt}`,
            }),
        )
      }
      const [first, ...rest] = writes
      if (first) await db.batch([first, ...rest])
    },
  }
}
