import type { createDb } from '@server/db/client'
import { userSettings } from '@server/db/schema'
import { and, eq, isNull } from 'drizzle-orm'
import type { UserSettingsRepo } from '../ports'

type Db = ReturnType<typeof createDb>

export function createUserSettingsRepo(db: Db): UserSettingsRepo {
  return {
    async get(userId, key) {
      const [row] = await db
        .select({ value: userSettings.value })
        .from(userSettings)
        .where(and(eq(userSettings.userId, userId), eq(userSettings.key, key), isNull(userSettings.deletedAt)))
        .limit(1)
      return row?.value ?? null
    },

    async list(key) {
      return db
        .select({ userId: userSettings.userId, value: userSettings.value })
        .from(userSettings)
        .where(and(eq(userSettings.key, key), isNull(userSettings.deletedAt)))
    },

    async put(userId, key, value, now) {
      await db
        .insert(userSettings)
        .values({ userId, key, value, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [userSettings.userId, userSettings.key],
          set: { value, updatedAt: now, deletedAt: null },
        })
    },

    async delete(userId, key, now) {
      await db
        .update(userSettings)
        .set({ deletedAt: now, updatedAt: now })
        .where(and(eq(userSettings.userId, userId), eq(userSettings.key, key), isNull(userSettings.deletedAt)))
    },
  }
}
