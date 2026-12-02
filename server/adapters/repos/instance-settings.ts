import type { createDb } from '@server/db/client'
import { instanceSettings } from '@server/db/schema'
import type { InstanceSettingKey, InstanceSettingsRepo } from '@server/usecases/ports'
import { eq, inArray } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createInstanceSettingsRepo(db: Db): InstanceSettingsRepo {
  return {
    async getMany(keys) {
      if (keys.length === 0) return {}
      const rows = await db.select().from(instanceSettings).where(inArray(instanceSettings.key, keys))
      return Object.fromEntries(rows.map((row) => [row.key as InstanceSettingKey, row.value]))
    },

    async getOrInsert(key, value, now) {
      await db.insert(instanceSettings).values({ key, value, updatedAt: now }).onConflictDoNothing()
      const rows = await db.select().from(instanceSettings).where(eq(instanceSettings.key, key)).limit(1)
      if (!rows[0]) throw new Error(`The instance setting ${key} was not stored.`)
      return rows[0].value
    },

    async set(key, value, now) {
      await db
        .insert(instanceSettings)
        .values({ key, value, updatedAt: now })
        .onConflictDoUpdate({ target: instanceSettings.key, set: { value, updatedAt: now } })
    },

    async delete(keys) {
      if (keys.length === 0) return
      await db.delete(instanceSettings).where(inArray(instanceSettings.key, keys))
    },
  }
}
