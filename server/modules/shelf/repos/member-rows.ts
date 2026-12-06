// A member's rows across the shelf's tables: what keeps a work the library would otherwise sweep,
// and what a member's removal deletes. airfin-core's tables carry no foreign key to users.
import {
  bookAnnotations,
  jfCustomListItems,
  jfCustomLists,
  jfMediaItems,
  jfPlaybackHistory,
  jfUserPlayback,
  jfUserPreferences,
} from '@server/db/schema'
import { and, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm'
import type { MemberRowsRepo } from '../ports'
import { CHUNK, type Db } from './jf'

/** A member's row that says something: saved, played, or a place in it. */
const saysSomething = or(
  isNotNull(jfUserPlayback.favoritedAt),
  eq(jfUserPlayback.isPlayed, true),
  gt(jfUserPlayback.positionTicks, 0),
  isNotNull(jfUserPlayback.textPosition),
)

export function createMemberRowsRepo(db: Db): MemberRowsRepo {
  return {
    async keptItems(itemIds) {
      const kept = new Set<string>()
      // Each query names the chunk twice, so half the usual chunk keeps it within D1's limit.
      const size = CHUNK / 2
      for (let start = 0; start < itemIds.length; start += size) {
        const chunk = itemIds.slice(start, start + size)
        // The work itself or anything under it.
        const inTree = or(inArray(jfMediaItems.id, chunk), inArray(jfMediaItems.rootId, chunk))
        const [marked, listed] = await Promise.all([
          db
            .selectDistinct({ id: jfMediaItems.id, rootId: jfMediaItems.rootId })
            .from(jfUserPlayback)
            .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfUserPlayback.itemId))
            .where(and(isNull(jfUserPlayback.deletedAt), saysSomething, inTree)),
          db
            .selectDistinct({ id: jfMediaItems.id, rootId: jfMediaItems.rootId })
            .from(jfCustomListItems)
            .innerJoin(jfMediaItems, eq(jfMediaItems.id, jfCustomListItems.itemId))
            .where(and(isNull(jfCustomListItems.deletedAt), inTree)),
        ])
        for (const row of [...marked, ...listed]) {
          if (chunk.includes(row.id)) kept.add(row.id)
          else if (row.rootId && chunk.includes(row.rootId)) kept.add(row.rootId)
        }
      }
      return kept
    },

    async deleteMember(userId) {
      await db.batch([
        db.delete(jfUserPlayback).where(eq(jfUserPlayback.userId, userId)),
        db.delete(jfPlaybackHistory).where(eq(jfPlaybackHistory.userId, userId)),
        db.delete(jfUserPreferences).where(eq(jfUserPreferences.userId, userId)),
        db.delete(jfCustomLists).where(eq(jfCustomLists.ownerUserId, userId)),
        db.delete(bookAnnotations).where(eq(bookAnnotations.userId, userId)),
      ])
    },
  }
}
