import type { createDb } from '@server/db/client'
import { user } from '@server/db/schema'
import type { AccountPreferencesRepo } from '@server/usecases/ports'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/** Preferences kept on the account itself, so the session carries them to every device. */
export function createAccountPreferencesRepo(db: Db): AccountPreferencesRepo {
  return {
    async getInterfaceLanguage(userId) {
      const [row] = await db.select({ language: user.interfaceLanguage }).from(user).where(eq(user.id, userId)).limit(1)
      return row?.language ?? null
    },

    async setInterfaceLanguage(userId, language) {
      await db.update(user).set({ interfaceLanguage: language, updatedAt: new Date() }).where(eq(user.id, userId))
    },
  }
}
