import type { createDb } from '@server/db/client'
import { memberMetadataPreferences, metadataAddons, metadataPreferences } from '@server/db/schema'
import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import type { MetadataAddonRecord, MetadataSettingsRepo } from '@server/usecases/ports'
import type { MetadataPreferences } from '@shared/types'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const PREFERENCES_ID = 'instance'

const DEFAULT_PREFERENCES: MetadataPreferences = {
  language: null,
  localizedArtwork: true,
  refreshInterval: 'weekly',
  lastRefreshedAt: null,
  refreshRequestedAt: null,
}

export function createMetadataSettingsRepo(db: Db, credentialsSecret: string): MetadataSettingsRepo {
  const getPreferences = async (): Promise<MetadataPreferences> => {
    const [row] = await db.select().from(metadataPreferences).where(eq(metadataPreferences.id, PREFERENCES_ID))
    if (!row) return { ...DEFAULT_PREFERENCES }
    return {
      language: row.language,
      localizedArtwork: row.localizedArtwork,
      refreshInterval: row.refreshInterval,
      lastRefreshedAt: row.lastRefreshedAt,
      refreshRequestedAt: row.refreshRequestedAt,
    }
  }

  return {
    async listAddons() {
      const rows = await db.select().from(metadataAddons)
      return Promise.all(
        rows.map(async (row): Promise<MetadataAddonRecord> => {
          const key =
            row.id === 'daosearch' && row.apiKey
              ? await decryptConnectorPayload(credentialsSecret, row.apiKey).catch(() => null)
              : row.apiKey
          return { ...row, apiKey: typeof key === 'string' ? key : null }
        }),
      )
    },

    async saveAddon(id, input) {
      const updatedAt = new Date().toISOString()
      const apiKey =
        id === 'daosearch' && input.apiKey
          ? await encryptConnectorPayload(credentialsSecret, input.apiKey)
          : input.apiKey
      const values = { enabled: input.enabled, apiKey, updatedAt }
      await db
        .insert(metadataAddons)
        .values({ id, ...values })
        .onConflictDoUpdate({ target: metadataAddons.id, set: values })
      return { id, ...values, apiKey: input.apiKey }
    },

    getPreferences,

    async savePreferences(input) {
      const next = { ...(await getPreferences()), ...input }
      const values = {
        language: next.language,
        localizedArtwork: next.localizedArtwork,
        refreshInterval: next.refreshInterval,
        lastRefreshedAt: next.lastRefreshedAt,
        refreshRequestedAt: next.refreshRequestedAt,
        updatedAt: new Date().toISOString(),
      }
      await db
        .insert(metadataPreferences)
        .values({ id: PREFERENCES_ID, ...values })
        .onConflictDoUpdate({ target: metadataPreferences.id, set: values })
      return next
    },

    async getMemberLanguage(userId) {
      const [row] = await db
        .select({ language: memberMetadataPreferences.language })
        .from(memberMetadataPreferences)
        .where(eq(memberMetadataPreferences.userId, userId))
      return row?.language ?? null
    },

    async saveMemberLanguage(userId, language) {
      if (language === null) {
        await db.delete(memberMetadataPreferences).where(eq(memberMetadataPreferences.userId, userId))
        return
      }
      const updatedAt = new Date().toISOString()
      await db
        .insert(memberMetadataPreferences)
        .values({ userId, language, updatedAt })
        .onConflictDoUpdate({ target: memberMetadataPreferences.userId, set: { language, updatedAt } })
    },
  }
}
