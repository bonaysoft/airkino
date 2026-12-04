import type { createDb } from '@server/db/client'
import { novelFollows, novelWatches } from '@server/db/schema'
import type { NovelFollowRecord, NovelFollowsRepo } from '@server/usecases/ports'
import { and, asc, desc, eq, isNull, lte, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const live = (mediaKey: string) => and(eq(novelFollows.mediaKey, mediaKey), isNull(novelFollows.endedAt))

export function createNovelFollowsRepo(db: Db): NovelFollowsRepo {
  return {
    async listForUser(userId) {
      return db
        .select()
        .from(novelFollows)
        .where(eq(novelFollows.userId, userId))
        .orderBy(sql`${novelFollows.endedAt} IS NOT NULL`, desc(novelFollows.createdAt), asc(novelFollows.id))
    },

    async get(userId, mediaKey) {
      const [row] = await db
        .select()
        .from(novelFollows)
        .where(and(eq(novelFollows.userId, userId), eq(novelFollows.mediaKey, mediaKey)))
        .limit(1)
      return row ?? null
    },

    async follow(record) {
      const [row] = await db
        .insert(novelFollows)
        .values(record)
        .onConflictDoUpdate({
          target: [novelFollows.userId, novelFollows.mediaKey],
          set: {
            title: record.title,
            author: record.author,
            coverUrl: record.coverUrl,
            // A live follow keeps its count; one that had ended starts again from nothing.
            newChapters: sql`CASE WHEN ${novelFollows.endedAt} IS NULL THEN ${novelFollows.newChapters} ELSE 0 END`,
            endedAt: null,
          },
        })
        .returning()
      return row as NovelFollowRecord
    },

    async unfollow(userId, mediaKey) {
      const rows = await db
        .delete(novelFollows)
        .where(and(eq(novelFollows.userId, userId), eq(novelFollows.mediaKey, mediaKey)))
        .returning({ id: novelFollows.id })
      return rows.length === 1
    },

    async markSeen(userId, mediaKey) {
      const rows = await db
        .update(novelFollows)
        .set({ newChapters: 0 })
        .where(and(eq(novelFollows.userId, userId), eq(novelFollows.mediaKey, mediaKey)))
        .returning({ id: novelFollows.id })
      return rows.length === 1
    },

    async listFollowers(mediaKey) {
      const rows = await db.select({ userId: novelFollows.userId }).from(novelFollows).where(live(mediaKey))
      return rows.map((row) => row.userId)
    },

    async getWatch(mediaKey) {
      const [row] = await db.select().from(novelWatches).where(eq(novelWatches.mediaKey, mediaKey)).limit(1)
      return row ?? null
    },

    async startWatch(record) {
      await db.insert(novelWatches).values(record).onConflictDoNothing()
    },

    async listDueWatches(checkedBefore, limit) {
      return db
        .select()
        .from(novelWatches)
        .where(lte(novelWatches.checkedAt, checkedBefore))
        .orderBy(asc(novelWatches.checkedAt), asc(novelWatches.mediaKey))
        .limit(limit)
    },

    async recordCheck(watch, added, novel) {
      const recorded = db
        .update(novelWatches)
        .set({
          lastChapterId: watch.lastChapterId,
          lastChapterTitle: watch.lastChapterTitle,
          chapterCount: watch.chapterCount,
          checkedAt: watch.checkedAt,
        })
        .where(eq(novelWatches.mediaKey, watch.mediaKey))
      if (!novel && added === 0) {
        await recorded
        return
      }
      await db.batch([
        recorded,
        db
          .update(novelFollows)
          .set({ ...(novel ?? {}), newChapters: sql`${novelFollows.newChapters} + ${added}` })
          .where(live(watch.mediaKey)),
      ])
    },

    async endFollows(mediaKey, added, now) {
      await db.batch([
        db
          .update(novelFollows)
          .set({ endedAt: now, newChapters: sql`${novelFollows.newChapters} + ${added}` })
          .where(live(mediaKey)),
        db.delete(novelWatches).where(eq(novelWatches.mediaKey, mediaKey)),
      ])
    },

    async dropWatchIfUnfollowed(mediaKey) {
      await db
        .delete(novelWatches)
        .where(
          and(
            eq(novelWatches.mediaKey, mediaKey),
            sql`NOT EXISTS (SELECT 1 FROM ${novelFollows} WHERE ${novelFollows.mediaKey} = ${mediaKey} AND ${novelFollows.endedAt} IS NULL)`,
          ),
        )
    },
  }
}
