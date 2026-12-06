import type { createDb } from '@server/db/client'
import { subtitleSources } from '@server/db/schema'
import type { SubtitleSettingsRepo, SubtitleSourceRecord } from '@server/usecases/ports'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createSubtitleSettingsRepo(db: Db): SubtitleSettingsRepo {
  return {
    async listSources() {
      const rows = await db.select().from(subtitleSources)
      return rows.map(
        (row): SubtitleSourceRecord => ({
          id: row.id,
          enabled: row.enabled,
          credentialsEncrypted: row.credentialsEncrypted,
          username: row.username,
          status: row.status,
          message: row.message,
          resetAt: row.resetAt,
        }),
      )
    },

    async saveSource(record) {
      const { id, ...rest } = record
      const values = { ...rest, updatedAt: new Date().toISOString() }
      await db
        .insert(subtitleSources)
        .values({ id, ...values })
        .onConflictDoUpdate({ target: subtitleSources.id, set: values })
    },

    async setSourceStatus(id, status) {
      await db
        .update(subtitleSources)
        .set({ ...status, updatedAt: new Date().toISOString() })
        .where(eq(subtitleSources.id, id))
    },
  }
}
