import { jfCustomLists, jfMediaItems } from '@server/db/schema'
import { MemoryCache, type PluginRegistry, TmdbClient } from '@tftt/airfin-core'
import { eq, max } from 'drizzle-orm'
import type { CollectionsRebuild } from '../ports'
import type { Db } from './jf'

const COLLECTION_PLUGINS = ['tmdb-boxsets', 'smart-collections'] as const

export function createCollectionsRebuild(db: Db, plugins: PluginRegistry, fetchFn?: typeof fetch): CollectionsRebuild {
  const cache = new MemoryCache()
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
      for (const pluginId of COLLECTION_PLUGINS) await plugins.runPlugin(db, tmdb, pluginId)
      return true
    },
  }
}
