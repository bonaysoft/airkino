import type { createDb } from '@server/db/client'
import { novelWatches, type SubscriptionRow, subscriptions, user } from '@server/db/schema'
import type { SubscriptionDisplay, SubscriptionRecord, SubscriptionsRepo } from '@server/usecases/ports'
import type { SubscriptionSubject } from '@shared/types'
import { and, asc, desc, eq, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

const liveNovel = (mediaKey: string) =>
  and(eq(subscriptions.subjectKey, mediaKey), eq(subscriptions.subjectType, 'novel'), isNull(subscriptions.endedAt))

export function createSubscriptionsRepo(db: Db): SubscriptionsRepo {
  async function byId(id: string): Promise<SubscriptionRecord | null> {
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1)
    return row ? toRecord(row) : null
  }

  return {
    async listForUser(userId, subject) {
      const rows = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, userId), subject ? eq(subscriptions.subjectType, subject) : undefined))
        .orderBy(sql`${subscriptions.endedAt} IS NOT NULL`, desc(subscriptions.createdAt), asc(subscriptions.id))
      return rows.map(toRecord)
    },

    async listLive(subject, limit) {
      const rows = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.subjectType, subject), isNull(subscriptions.endedAt)))
        .orderBy(asc(subscriptions.createdAt))
        .limit(limit)
      return rows.map(toRecord)
    },

    async get(userId, subjectKey) {
      const [row] = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, userId), eq(subscriptions.subjectKey, subjectKey)))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async follow(record) {
      const [row] = await db
        .insert(subscriptions)
        .values(toRow(record))
        .onConflictDoUpdate({
          target: [subscriptions.userId, subscriptions.subjectType, subscriptions.subjectKey],
          set: {
            mode: record.mode,
            scope: record.scope,
            bookFormats: record.bookFormats,
            displayJson: JSON.stringify(record.display),
            // A live follow keeps its count and what it knows; one that had ended starts again.
            newCount: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.newCount} ELSE 0 END`,
            knownJson: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.knownJson} ELSE ${record.known ? JSON.stringify(record.known) : null} END`,
            createdAt: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.createdAt} ELSE ${record.createdAt} END`,
            nextCheckAt: record.nextCheckAt,
            endedAt: null,
          },
        })
        .returning()
      return toRecord(row as SubscriptionRow)
    },

    async update(id, patch) {
      const rows = await db
        .update(subscriptions)
        .set(patch)
        .where(eq(subscriptions.id, id))
        .returning({ id: subscriptions.id })
      return rows[0] ? byId(rows[0].id) : null
    },

    async remove(userId, subjectKey) {
      const [row] = await db
        .delete(subscriptions)
        .where(and(eq(subscriptions.userId, userId), eq(subscriptions.subjectKey, subjectKey)))
        .returning()
      return row ? toRecord(row) : null
    },

    async markSeen(userId, subjectKey) {
      const rows = await db
        .update(subscriptions)
        .set({ newCount: 0 })
        .where(and(eq(subscriptions.userId, userId), eq(subscriptions.subjectKey, subjectKey)))
        .returning({ id: subscriptions.id })
      return rows.length === 1
    },

    async listDue(now, limit) {
      const rows = await db
        .select({ subscription: subscriptions, role: user.role })
        .from(subscriptions)
        .innerJoin(user, eq(user.id, subscriptions.userId))
        .where(
          and(
            isNull(subscriptions.endedAt),
            ne(subscriptions.subjectType, 'novel'),
            isNotNull(subscriptions.nextCheckAt),
            lte(subscriptions.nextCheckAt, now),
          ),
        )
        .orderBy(asc(subscriptions.nextCheckAt), asc(subscriptions.id))
        .limit(limit)
      return rows.map((row) => ({ ...toRecord(row.subscription), followerIsAdmin: row.role === 'admin' }))
    },

    async recordCheck(id, check) {
      await db
        .update(subscriptions)
        .set({
          knownJson: check.known ? JSON.stringify(check.known) : null,
          newCount: sql`${subscriptions.newCount} + ${check.added}`,
          checkedAt: check.checkedAt,
          nextCheckAt: check.nextCheckAt,
        })
        .where(eq(subscriptions.id, id))
    },

    async listFollowers(subjectKey) {
      const rows = await db.select({ userId: subscriptions.userId }).from(subscriptions).where(liveNovel(subjectKey))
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

    async recordNovelCheck(watch, added, novel) {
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
          .update(subscriptions)
          .set({
            ...(novel
              ? {
                  displayJson: JSON.stringify({
                    title: novel.title,
                    subtitle: novel.author,
                    imageUrl: novel.coverUrl,
                  } satisfies SubscriptionDisplay),
                }
              : {}),
            newCount: sql`${subscriptions.newCount} + ${added}`,
          })
          .where(liveNovel(watch.mediaKey)),
      ])
    },

    async endNovelFollows(mediaKey, added, now) {
      await db.batch([
        db
          .update(subscriptions)
          .set({ endedAt: now, newCount: sql`${subscriptions.newCount} + ${added}` })
          .where(liveNovel(mediaKey)),
        db.delete(novelWatches).where(eq(novelWatches.mediaKey, mediaKey)),
      ])
    },

    async dropWatchIfUnfollowed(mediaKey) {
      await db
        .delete(novelWatches)
        .where(
          and(
            eq(novelWatches.mediaKey, mediaKey),
            sql`NOT EXISTS (SELECT 1 FROM ${subscriptions} WHERE ${subscriptions.subjectKey} = ${mediaKey} AND ${subscriptions.subjectType} = 'novel' AND ${subscriptions.endedAt} IS NULL)`,
          ),
        )
    },
  }
}

function toRecord(row: SubscriptionRow): SubscriptionRecord {
  return {
    id: row.id,
    userId: row.userId,
    subject: row.subjectType as SubscriptionSubject,
    subjectKey: row.subjectKey,
    mode: row.mode,
    scope: row.scope,
    bookFormats: row.bookFormats,
    known: row.knownJson ? (JSON.parse(row.knownJson) as string[]) : null,
    newCount: row.newCount,
    display: JSON.parse(row.displayJson) as SubscriptionDisplay,
    nextCheckAt: row.nextCheckAt,
    checkedAt: row.checkedAt,
    createdAt: row.createdAt,
    endedAt: row.endedAt,
  }
}

function toRow(record: SubscriptionRecord) {
  return {
    id: record.id,
    userId: record.userId,
    subjectType: record.subject,
    subjectKey: record.subjectKey,
    mode: record.mode,
    scope: record.scope,
    bookFormats: record.bookFormats,
    knownJson: record.known ? JSON.stringify(record.known) : null,
    newCount: record.newCount,
    displayJson: JSON.stringify(record.display),
    nextCheckAt: record.nextCheckAt,
    checkedAt: record.checkedAt,
    createdAt: record.createdAt,
    endedAt: record.endedAt,
  }
}
