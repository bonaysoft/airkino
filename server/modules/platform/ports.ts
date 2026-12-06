import type { SiteSettingKey, SiteSettingValues } from '@shared/settings'

/** A site setting as stored: its JSON in `value`, or sealed in `valueEncrypted` for a secret. */
export interface SiteSettingRow {
  key: SiteSettingKey
  value: string | null
  valueEncrypted: string | null
}

export interface SiteSettingsRepo {
  /** The rows of these keys that hold a value. */
  getMany(keys: readonly SiteSettingKey[]): Promise<SiteSettingRow[]>
  put(row: SiteSettingRow, now: number): Promise<void>
  /** Stores the row unless the key holds a value already, and returns the row the key holds. */
  putIfAbsent(row: SiteSettingRow, now: number): Promise<SiteSettingRow>
  /** Stores a number unless the key already holds one at least as large. */
  raise(key: SiteSettingKey, value: number, now: number): Promise<void>
  /** Clears the keys; their rows stay as tombstones. */
  delete(keys: readonly SiteSettingKey[], now: number): Promise<void>
}

/** Encrypts credentials at rest (with the credentials secret) and decrypts them to use. */
export interface SecretSealer {
  seal(value: unknown): Promise<string>
  open(envelope: string): Promise<unknown>
}

type NumericSiteSettingKey = {
  [K in SiteSettingKey]: SiteSettingValues[K] extends number ? K : never
}[SiteSettingKey]

/**
 * The site's settings, each read and written as the type shared/settings.ts gives its key. A
 * secret setting is sealed on the way in and opened on the way out.
 */
export interface SiteSettings {
  /** The setting's value, or null when it is not set. */
  get<K extends SiteSettingKey>(key: K): Promise<SiteSettingValues[K] | null>
  /** The values of these keys in one read; a key that is not set is left out. */
  getMany<K extends SiteSettingKey>(keys: readonly K[]): Promise<Partial<Pick<SiteSettingValues, K>>>
  set<K extends SiteSettingKey>(key: K, value: SiteSettingValues[K], now: number): Promise<void>
  /** Sets the value unless the key has one already, and returns the value the key holds. */
  getOrInsert<K extends SiteSettingKey>(key: K, value: SiteSettingValues[K], now: number): Promise<SiteSettingValues[K]>
  /** Sets a number unless the key already holds one at least as large, in one write. */
  raise(key: NumericSiteSettingKey, value: number, now: number): Promise<void>
  delete(keys: readonly SiteSettingKey[], now: number): Promise<void>
}
