import type { createDb } from '@server/db/client'
import { calendarSchedules } from '@server/db/schema'
import type { CalendarSchedulesRepo } from '@server/usecases/ports'
import { and, gte, lt, sql } from 'drizzle-orm'

// Three bindings per row, below D1's 100 bindings per statement.
const WRITE_BATCH_SIZE = 30

export function createCalendarSchedulesRepo(db: ReturnType<typeof createDb>): CalendarSchedulesRepo {
  return {
    async list(keys, oldest) {
      if (keys.length === 0) return []
      return db
        .select()
        .from(calendarSchedules)
        .where(
          and(
            sql`${calendarSchedules.key} IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`,
            gte(calendarSchedules.updatedAt, oldest),
          ),
        )
    },

    async save(records, oldest) {
      const writes = []
      for (let start = 0; start < records.length; start += WRITE_BATCH_SIZE) {
        writes.push(
          db
            .insert(calendarSchedules)
            .values(records.slice(start, start + WRITE_BATCH_SIZE))
            .onConflictDoUpdate({
              target: calendarSchedules.key,
              set: { schedule: sql`excluded.schedule`, updatedAt: sql`excluded.updated_at` },
              setWhere: sql`excluded.updated_at >= ${calendarSchedules.updatedAt}`,
            }),
        )
      }
      const [first, ...rest] = writes
      if (first)
        await db.batch([first, ...rest, db.delete(calendarSchedules).where(lt(calendarSchedules.updatedAt, oldest))])
    },

    async listLanguages() {
      const rows = await db
        .selectDistinct({ language: sql<string>`json_extract(${calendarSchedules.key}, '$[1]')` })
        .from(calendarSchedules)
      return rows
        .map((row) => row.language)
        .filter((lang): lang is string => typeof lang === 'string' && lang.length > 0)
    },
  }
}
