import type { createDb } from '@server/db/client'
import { calendarSchedules } from '@server/db/schema'
import type { CalendarSchedulesRepo } from '@server/usecases/ports'
import { sql } from 'drizzle-orm'

// Five bindings per row, below D1's 100 bindings per statement.
const WRITE_BATCH_SIZE = 18

export function createCalendarSchedulesRepo(db: ReturnType<typeof createDb>): CalendarSchedulesRepo {
  return {
    async list(keys) {
      if (keys.length === 0) return []
      return db
        .select()
        .from(calendarSchedules)
        .where(sql`${calendarSchedules.key} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`)
    },

    async save(records) {
      const writes = []
      for (let start = 0; start < records.length; start += WRITE_BATCH_SIZE) {
        writes.push(
          db
            .insert(calendarSchedules)
            .values(records.slice(start, start + WRITE_BATCH_SIZE))
            .onConflictDoUpdate({
              target: calendarSchedules.key,
              set: {
                schedule: sql`coalesce(excluded.schedule, ${calendarSchedules.schedule})`,
                updatedAt: sql`CASE WHEN excluded.schedule IS NOT NULL THEN excluded.updated_at ELSE ${calendarSchedules.updatedAt} END`,
                retryAt: sql`excluded.retry_at`,
                failureCount: sql`excluded.failure_count`,
              },
              setWhere: sql`(excluded.schedule IS NOT NULL AND (excluded.updated_at >= ${calendarSchedules.updatedAt} OR ${calendarSchedules.schedule} IS NULL)) OR (excluded.schedule IS NULL AND excluded.retry_at >= ${calendarSchedules.retryAt})`,
            }),
        )
      }
      const [first, ...rest] = writes
      if (first) await db.batch([first, ...rest])
    },
  }
}
