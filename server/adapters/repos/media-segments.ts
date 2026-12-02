import { createDefaultPluginRegistry, MemoryCache, TmdbClient } from '@bonaysoft/airfin-core'
import type { createDb } from '@server/db/client'
import { jfMediaItems } from '@server/db/schema'
import type { MediaSegment, MediaSegmentsGateway } from '@server/usecases/ports'
import { eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const SEGMENT_TYPES: Record<string, MediaSegment['type']> = {
  Intro: 'intro',
  Outro: 'credits',
  Recap: 'recap',
}

/**
 * Opening and credits markers from the built-in Jellyfin server's plugins (IntroDB through the
 * intro-skipper plugin, when an administrator installed it), the same ones Jellyfin clients get.
 */
export function createMediaSegmentsGateway(db: Db): MediaSegmentsGateway {
  const cache = new MemoryCache()
  const plugins = createDefaultPluginRegistry({ cache })
  return {
    async forItem(itemId) {
      const [item] = await db.select().from(jfMediaItems).where(eq(jfMediaItems.id, itemId)).limit(1)
      if (!item) return []
      const segments = await plugins.getPluginMediaSegments(db, new TmdbClient({ cache }), item)
      return segments.map((segment) => ({
        type: SEGMENT_TYPES[segment.Type] ?? 'other',
        startTicks: segment.StartTicks,
        endTicks: segment.EndTicks,
      }))
    },
  }
}
