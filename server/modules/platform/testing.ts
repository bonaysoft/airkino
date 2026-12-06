import { SECRET_SITE_SETTING_KEYS, type SiteSettingKey, type SiteSettingValues } from '@shared/settings'
import type { SecretSealer, SiteSettingRow, SiteSettings, SiteSettingsRepo } from './ports'
import { createSiteSettings } from './usecases/site-settings'

const SECRET_KEYS: ReadonlySet<SiteSettingKey> = new Set(SECRET_SITE_SETTING_KEYS)

/** Site setting rows kept in memory, behaving like the D1 repository. */
export function createMemorySiteSettingsRepo(): SiteSettingsRepo & { rows: Map<SiteSettingKey, SiteSettingRow> } {
  const rows = new Map<SiteSettingKey, SiteSettingRow>()
  return {
    rows,
    async getMany(keys) {
      return keys.flatMap((key) => rows.get(key) ?? [])
    },
    async put(row) {
      rows.set(row.key, row)
    },
    async putIfAbsent(row) {
      const stored = rows.get(row.key) ?? row
      rows.set(row.key, stored)
      return stored
    },
    async raise(key, value) {
      const stored = rows.get(key)
      if (stored && Number(stored.value) >= value) return
      rows.set(key, { key, value: JSON.stringify(value), valueEncrypted: null })
    },
    async delete(keys) {
      for (const key of keys) rows.delete(key)
    },
  }
}

/** A sealer that marks what it sealed without encrypting it. */
export const plainSealer: SecretSealer = {
  seal: async (value) => `sealed:${JSON.stringify(value)}`,
  open: async (envelope) => JSON.parse(envelope.replace(/^sealed:/u, '')),
}

/** The typed site settings over memory, holding `initial`. */
export function createMemorySiteSettings(initial: Partial<SiteSettingValues> = {}): SiteSettings {
  const repo = createMemorySiteSettingsRepo()
  for (const [key, value] of Object.entries(initial) as Array<[SiteSettingKey, unknown]>) {
    const json = JSON.stringify(value)
    repo.rows.set(
      key,
      SECRET_KEYS.has(key)
        ? { key, value: null, valueEncrypted: `sealed:${json}` }
        : { key, value: json, valueEncrypted: null },
    )
  }
  return createSiteSettings(repo, plainSealer)
}
