import { jfMediaItems } from '@server/db/schema'
import { createDefaultPluginRegistry, MemoryCache, TmdbClient } from '@tftt/airfin-core'
import { and, eq } from 'drizzle-orm'
import type { MediaSegment, MediaSegmentsGateway } from '../ports'
import { type Db, liveItem } from './jf'

const SEGMENT_TYPES: Record<string, MediaSegment['type']> = {
  Intro: 'intro',
  Outro: 'credits',
  Recap: 'recap',
}

export function createMediaSegmentsGateway(db: Db): MediaSegmentsGateway {
  const cache = new MemoryCache()
  const plugins = createDefaultPluginRegistry({ cache })
  return {
    async forItem(itemId) {
      const [item] = await db
        .select()
        .from(jfMediaItems)
        .where(and(eq(jfMediaItems.id, itemId), liveItem))
        .limit(1)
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
