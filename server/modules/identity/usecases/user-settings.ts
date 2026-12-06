import { type UserSettingKey, type UserSettingValues, userSettingSchemas } from '@shared/settings'
import type { UserSettings, UserSettingsRepo } from '../ports'

/** The typed member settings over their rows: values are checked against their key's schema both ways. */
export function createUserSettings(repo: UserSettingsRepo): UserSettings {
  const decode = <K extends UserSettingKey>(key: K, json: string): UserSettingValues[K] =>
    userSettingSchemas[key].parse(JSON.parse(json))
  return {
    async get(userId, key) {
      const json = await repo.get(userId, key)
      return json === null ? null : decode(key, json)
    },

    async list(key) {
      return new Map((await repo.list(key)).map((row) => [row.userId, decode(key, row.value)]))
    },

    async set(userId, key, value, now) {
      if (value === null) await repo.delete(userId, key, now)
      else await repo.put(userId, key, JSON.stringify(userSettingSchemas[key].parse(value)), now)
    },
  }
}
