import type { createDb } from '@server/db/client'
import { inboxMessages } from '@server/db/schema'
import { and, count, desc, eq, gte, isNull, lt, notInArray, sql } from 'drizzle-orm'
import type { NotificationPayload } from '../domain/notifications'
import type { InboxMessageRecord, InboxRepo } from '../ports'

type Db = ReturnType<typeof createDb>
type Row = typeof inboxMessages.$inferSelect

const newestFirst = [desc(inboxMessages.createdAt), desc(inboxMessages.id)]
const live = isNull(inboxMessages.deletedAt)

function toRecord(row: Row): InboxMessageRecord {
  return {
    id: row.id,
    userId: row.userId,
    event: row.event,
    payload: row.payload as NotificationPayload,
    link: row.link,
    groupKey: row.groupKey,
    readAt: row.readAt,
    createdAt: row.createdAt,
  }
}

export function createInboxRepo(db: Db): InboxRepo {
  return {
    async add(record) {
      const rows = await db
        .insert(inboxMessages)
        .values({
          id: record.id,
          userId: record.userId,
          event: record.event,
          payload: record.payload as Record<string, unknown>,
          link: record.link,
          groupKey: record.groupKey,
          readAt: record.readAt,
          createdAt: record.createdAt,
          updatedAt: record.createdAt,
        })
        .onConflictDoNothing()
        .returning({ id: inboxMessages.id })
      return rows.length > 0
    },

    async findUnreadGroup(userId, groupKey, since) {
      const [row] = await db
        .select()
        .from(inboxMessages)
        .where(
          and(
            eq(inboxMessages.userId, userId),
            isNull(inboxMessages.readAt),
            eq(inboxMessages.groupKey, groupKey),
            live,
            gte(inboxMessages.createdAt, since),
          ),
        )
        .orderBy(...newestFirst)
        .limit(1)
      return row ? toRecord(row) : null
    },

    async updatePayload(id, payload, now) {
      await db
        .update(inboxMessages)
        .set({ payload: payload as Record<string, unknown>, updatedAt: now })
        .where(eq(inboxMessages.id, id))
    },

    async list(userId, window) {
      const rows = await db
        .select()
        .from(inboxMessages)
        .where(and(eq(inboxMessages.userId, userId), live))
        .orderBy(...newestFirst)
        .limit(window.limit)
        .offset(window.offset)
      return rows.map(toRecord)
    },

    async count(userId) {
      const [row] = await db
        .select({ value: count() })
        .from(inboxMessages)
        .where(and(eq(inboxMessages.userId, userId), live))
      return row?.value ?? 0
    },

    async countUnread(userId) {
      const [row] = await db
        .select({ value: count() })
        .from(inboxMessages)
        .where(and(eq(inboxMessages.userId, userId), isNull(inboxMessages.readAt), live))
      return row?.value ?? 0
    },

    async markRead(userId, id, now) {
      const [row] = await db
        .select({ readAt: inboxMessages.readAt })
        .from(inboxMessages)
        .where(and(eq(inboxMessages.id, id), eq(inboxMessages.userId, userId), live))
      if (!row) return false
      if (row.readAt === null) {
        await db
          .update(inboxMessages)
          .set({ readAt: now, updatedAt: now })
          .where(and(eq(inboxMessages.id, id), eq(inboxMessages.userId, userId)))
      }
      return true
    },

    async markAllRead(userId, now) {
      await db
        .update(inboxMessages)
        .set({ readAt: now, updatedAt: now })
        .where(and(eq(inboxMessages.userId, userId), isNull(inboxMessages.readAt), live))
    },

    async purge(before, keep) {
      await db.delete(inboxMessages).where(lt(inboxMessages.createdAt, before))
      const crowded = await db
        .select({ userId: inboxMessages.userId })
        .from(inboxMessages)
        .groupBy(inboxMessages.userId)
        .having(sql`count(*) > ${keep}`)
      for (const { userId } of crowded) {
        const owner = eq(inboxMessages.userId, userId)
        const newest = db
          .select({ id: inboxMessages.id })
          .from(inboxMessages)
          .where(owner)
          .orderBy(...newestFirst)
          .limit(keep)
        await db.delete(inboxMessages).where(and(owner, notInArray(inboxMessages.id, newest)))
      }
    },
  }
}
