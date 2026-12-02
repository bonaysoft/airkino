import type { createDb } from '@server/db/client'
import { playerPreferences } from '@server/db/schema'
import type { PlayerPreferencesRepo } from '@server/usecases/ports'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createPlayerPreferencesRepo(db: Db): PlayerPreferencesRepo {
  return {
    async get(userId) {
      const [row] = await db.select().from(playerPreferences).where(eq(playerPreferences.userId, userId)).limit(1)
      return row ? { defaultPlayer: row.defaultPlayer } : null
    },

    async set(userId, preferences, updatedAt) {
      await db
        .insert(playerPreferences)
        .values({ userId, defaultPlayer: preferences.defaultPlayer, updatedAt })
        .onConflictDoUpdate({
          target: playerPreferences.userId,
          set: { defaultPlayer: preferences.defaultPlayer, updatedAt },
        })
    },
  }
}
