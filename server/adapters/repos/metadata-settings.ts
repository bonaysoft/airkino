import type { createDb } from '@server/db/client'
import { metadataAddons } from '@server/db/schema'
import type { MetadataSettingsRepo } from '@server/usecases/ports'
import { METADATA_ADDON_IDS } from '@shared/types'
import { inArray } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createMetadataSettingsRepo(db: Db): MetadataSettingsRepo {
  return {
    async listAddons() {
      return db
        .select()
        .from(metadataAddons)
        .where(inArray(metadataAddons.id, [...METADATA_ADDON_IDS]))
    },

    async saveAddon(id, input) {
      const updatedAt = new Date().toISOString()
      const values = { enabled: input.enabled, apiKey: input.apiKey, updatedAt }
      await db
        .insert(metadataAddons)
        .values({ id, ...values })
        .onConflictDoUpdate({ target: metadataAddons.id, set: values })
      return { id, ...values, apiKey: input.apiKey }
    },
  }
}
