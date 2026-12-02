import type { createDb } from '@server/db/client'
import { subtitlePreferences, subtitleSources } from '@server/db/schema'
import type { SubtitlePreferencesRecord, SubtitleSettingsRepo, SubtitleSourceRecord } from '@server/usecases/ports'
import type { SubtitleRetryDays } from '@shared/types'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const PREFERENCES_ID = 'instance'

/** Chinese first: Simplified, then Traditional, plus English; bilingual first; retried daily for 30 days. */
export const DEFAULT_SUBTITLE_PREFERENCES: SubtitlePreferencesRecord = {
  primaryLanguage: 'zh-Hans',
  fallbackLanguage: 'zh-Hant',
  extraLanguage: 'en',
  preferBilingual: true,
  embeddedCounts: true,
  retryInterval: 'daily',
  retryDays: 30,
  autoSync: true,
  translation: { enabled: false, baseUrl: null, model: 'gpt-4o-mini', keyEncrypted: null, keyHint: null },
}

export function createSubtitleSettingsRepo(db: Db): SubtitleSettingsRepo {
  return {
    async getPreferences() {
      const [row] = await db.select().from(subtitlePreferences).where(eq(subtitlePreferences.id, PREFERENCES_ID))
      if (!row) return structuredClone(DEFAULT_SUBTITLE_PREFERENCES)
      return {
        primaryLanguage: row.primaryLanguage,
        fallbackLanguage: row.fallbackLanguage,
        extraLanguage: row.extraLanguage,
        preferBilingual: row.preferBilingual,
        embeddedCounts: row.embeddedCounts,
        retryInterval: row.retryInterval,
        retryDays: row.retryDays as SubtitleRetryDays,
        autoSync: row.autoSync,
        translation: {
          enabled: row.translationEnabled,
          baseUrl: row.translationBaseUrl,
          model: row.translationModel,
          keyEncrypted: row.translationKeyEncrypted,
          keyHint: row.translationKeyHint,
        },
      }
    },

    async savePreferences(record) {
      const values = {
        primaryLanguage: record.primaryLanguage,
        fallbackLanguage: record.fallbackLanguage,
        extraLanguage: record.extraLanguage,
        preferBilingual: record.preferBilingual,
        embeddedCounts: record.embeddedCounts,
        retryInterval: record.retryInterval,
        retryDays: record.retryDays,
        autoSync: record.autoSync,
        translationEnabled: record.translation.enabled,
        translationBaseUrl: record.translation.baseUrl,
        translationModel: record.translation.model,
        translationKeyEncrypted: record.translation.keyEncrypted,
        translationKeyHint: record.translation.keyHint,
        updatedAt: new Date().toISOString(),
      }
      await db
        .insert(subtitlePreferences)
        .values({ id: PREFERENCES_ID, ...values })
        .onConflictDoUpdate({ target: subtitlePreferences.id, set: values })
    },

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
