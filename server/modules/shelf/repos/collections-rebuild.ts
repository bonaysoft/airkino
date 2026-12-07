import { jfCustomLists, jfMediaItems, jfPlugins } from '@server/db/schema'
import { createDefaultPluginRegistry, MemoryCache, TmdbClient } from '@tftt/airfin-core'
import { eq, inArray, max } from 'drizzle-orm'
import type { CollectionsRebuild } from '../ports'
import type { Db } from './jf'

const COLLECTION_PLUGINS = ['tmdb-boxsets', 'smart-collections'] as const

export function createCollectionsRebuild(db: Db, fetchFn?: typeof fetch): CollectionsRebuild {
  const cache = new MemoryCache()
  const plugins = createDefaultPluginRegistry({ cache, fetchFn })
  return {
    async reconcile(source, options) {
      if (options.onlyWhenChanged) {
        const [catalog] = await db.select({ at: max(jfMediaItems.updatedAt) }).from(jfMediaItems)
        const [rebuilt] = await db
          .select({ at: max(jfCustomLists.updatedAt) })
          .from(jfCustomLists)
          .where(eq(jfCustomLists.source, 'smart'))
        if (!catalog?.at || (rebuilt?.at && rebuilt.at >= catalog.at)) return false
      }
      const tmdb = new TmdbClient({
        apiKey: source?.auth?.apiKey,
        baseUrl: source?.baseUrl,
        language: source?.language,
        cache,
        fetchFn,
      })
      const turnedOff = new Set(
        (
          await db
            .select()
            .from(jfPlugins)
            .where(inArray(jfPlugins.pluginId, [...COLLECTION_PLUGINS]))
        )
          .filter((row) => row.isInstalled === false || row.isEnabled === false)
          .map((row) => row.pluginId),
      )
      for (const pluginId of COLLECTION_PLUGINS) {
        if (!turnedOff.has(pluginId)) await plugins.runPlugin(db, tmdb, pluginId)
      }
      return true
    },
  }
}
