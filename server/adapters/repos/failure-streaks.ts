import type { createDb } from '@server/db/client'
import type { downloaders, indexers, storages } from '@server/db/schema'
import type { FailureStreaks } from '@server/usecases/ports'
import { eq, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/**
 * The run of failed health checks kept on a downloader's, an indexer's or a storage's own row.
 * The three tables name the columns alike, so one implementation serves them; `updated_at` is
 * left alone, because it guards the administrator's edits against each other.
 */
export function createFailureStreaks(db: Db, table: typeof downloaders | typeof indexers | typeof storages) {
  const rows = table as typeof indexers
  const streaks: FailureStreaks = {
    async recordHealthCheck(id, ok) {
      const [row] = await db
        .update(rows)
        .set(
          ok
            ? { failedCheckCount: 0, isFailureAlerted: false }
            : { failedCheckCount: sql`${rows.failedCheckCount} + 1` },
        )
        .where(eq(rows.id, id))
        .returning({ failures: rows.failedCheckCount, alerted: rows.isFailureAlerted })
      return row ?? null
    },

    async markFailureAlerted(id) {
      await db.update(rows).set({ isFailureAlerted: true }).where(eq(rows.id, id))
    },
  }
  return streaks
}
