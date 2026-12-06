import type { UserSettingKey, UserSettingValues } from '@shared/settings'
import type { UserSettings, UserSettingsRepo } from './ports'
import { createUserSettings } from './usecases/user-settings'

/** Member setting rows kept in memory, behaving like the D1 repository, holding each member's `initial` values. */
export function createMemoryUserSettingsRepo(
  initial: Record<string, Partial<UserSettingValues>> = {},
): UserSettingsRepo {
  const rows = new Map<string, { userId: string; key: UserSettingKey; value: string }>()
  const id = (userId: string, key: UserSettingKey) => `${userId}\u0000${key}`
  for (const [userId, values] of Object.entries(initial)) {
    for (const [key, value] of Object.entries(values) as Array<[UserSettingKey, unknown]>) {
      rows.set(id(userId, key), { userId, key, value: JSON.stringify(value) })
    }
  }
  return {
    async get(userId, key) {
      return rows.get(id(userId, key))?.value ?? null
    },
    async list(key) {
      return [...rows.values()].filter((row) => row.key === key).map(({ userId, value }) => ({ userId, value }))
    },
    async put(userId, key, value) {
      rows.set(id(userId, key), { userId, key, value })
    },
    async delete(userId, key) {
      rows.delete(id(userId, key))
    },
  }
}

/** The typed member settings over memory, holding each member's `initial` values by user id. */
export function createMemoryUserSettings(initial: Record<string, Partial<UserSettingValues>> = {}): UserSettings {
  return createUserSettings(createMemoryUserSettingsRepo(initial))
}
