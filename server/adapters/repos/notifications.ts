import type { createDb } from '@server/db/client'
import { notificationChannels, notificationDeliveries, notificationHealth, notificationRoutes } from '@server/db/schema'
import type { NotificationPayload } from '@server/domain/notifications'
import type { NotificationChannelRecord, NotificationDeliveryRecord, NotificationsRepo } from '@server/usecases/ports'
import { and, asc, count, eq, gte, isNull, lte, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>
type ChannelRow = typeof notificationChannels.$inferSelect
type DeliveryRow = typeof notificationDeliveries.$inferSelect

function toChannel(row: ChannelRow): NotificationChannelRecord {
  return {
    id: row.id,
    userId: row.userId,
    kind: row.kind,
    label: row.label,
    config: row.config,
    secretsEncrypted: row.secretsEncrypted,
    secretHints: row.secretHints,
    language: row.language,
    events: row.events,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastSentAt: row.lastSentAt,
    lastError: row.lastError,
  }
}

function toDelivery(row: DeliveryRow): NotificationDeliveryRecord {
  return {
    id: row.id,
    channelId: row.channelId,
    event: row.event,
    groupKey: row.groupKey,
    payload: row.payload as NotificationPayload,
    status: row.status,
    attempts: row.attempts,
    deliverAfter: row.deliverAfter,
    createdAt: row.createdAt,
    sentAt: row.sentAt,
    error: row.error,
  }
}

export function createNotificationsRepo(db: Db): NotificationsRepo {
  return {
    async listChannels() {
      const rows = await db
        .select()
        .from(notificationChannels)
        .where(isNull(notificationChannels.userId))
        .orderBy(asc(notificationChannels.createdAt), asc(notificationChannels.id))
      return rows.map(toChannel)
    },

    async getChannel(id) {
      const [row] = await db.select().from(notificationChannels).where(eq(notificationChannels.id, id))
      return row ? toChannel(row) : null
    },

    async getMemberChannel(userId) {
      const [row] = await db.select().from(notificationChannels).where(eq(notificationChannels.userId, userId))
      return row ? toChannel(row) : null
    },

    async saveChannel(record) {
      const values = {
        userId: record.userId,
        kind: record.kind,
        label: record.label,
        config: record.config,
        secretsEncrypted: record.secretsEncrypted,
        secretHints: record.secretHints,
        language: record.language,
        events: record.events,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        lastSentAt: record.lastSentAt,
        lastError: record.lastError,
      }
      await db
        .insert(notificationChannels)
        .values({ id: record.id, ...values })
        .onConflictDoUpdate({ target: notificationChannels.id, set: values })
    },

    async deleteChannel(id) {
      await db.batch([
        db.delete(notificationRoutes).where(eq(notificationRoutes.target, id)),
        db.delete(notificationChannels).where(eq(notificationChannels.id, id)),
      ])
    },

    async recordChannelResult(id, result, now) {
      await db
        .update(notificationChannels)
        .set(result.ok ? { lastSentAt: now, lastError: null } : { lastError: result.error })
        .where(eq(notificationChannels.id, id))
    },

    async countSentSince(since) {
      const rows = await db
        .select({ channelId: notificationDeliveries.channelId, value: count() })
        .from(notificationDeliveries)
        .where(and(eq(notificationDeliveries.status, 'sent'), gte(notificationDeliveries.sentAt, since)))
        .groupBy(notificationDeliveries.channelId)
      return Object.fromEntries(rows.map((row) => [row.channelId, row.value]))
    },

    async listRoutes() {
      return db.select().from(notificationRoutes)
    },

    async setRoute(event, target, enabled) {
      await db
        .insert(notificationRoutes)
        .values({ event, target, enabled })
        .onConflictDoUpdate({ target: [notificationRoutes.event, notificationRoutes.target], set: { enabled } })
    },

    async createDelivery(record) {
      await db.insert(notificationDeliveries).values({ ...record, payload: { ...record.payload } })
    },

    async findWaitingGroup(channelId, groupKey) {
      const [row] = await db
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.channelId, channelId),
            eq(notificationDeliveries.groupKey, groupKey),
            eq(notificationDeliveries.status, 'pending'),
            eq(notificationDeliveries.attempts, 0),
          ),
        )
        .limit(1)
      return row ? toDelivery(row) : null
    },

    async updateDeliveryPayload(id, payload) {
      await db
        .update(notificationDeliveries)
        .set({ payload: { ...payload } })
        .where(eq(notificationDeliveries.id, id))
    },

    async getDelivery(id) {
      const [row] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id))
      return row ? toDelivery(row) : null
    },

    async claimDelivery(id) {
      const rows = await db
        .update(notificationDeliveries)
        .set({ status: 'sending' })
        .where(and(eq(notificationDeliveries.id, id), eq(notificationDeliveries.status, 'pending')))
        .returning({ id: notificationDeliveries.id })
      return rows.length > 0
    },

    async finishDelivery(id, patch) {
      await db.update(notificationDeliveries).set(patch).where(eq(notificationDeliveries.id, id))
    },

    async listDueDeliveries(before, limit) {
      const rows = await db
        .select()
        .from(notificationDeliveries)
        .where(and(eq(notificationDeliveries.status, 'pending'), lte(notificationDeliveries.deliverAfter, before)))
        .orderBy(asc(notificationDeliveries.deliverAfter))
        .limit(limit)
      return rows.map(toDelivery)
    },

    async recordHealth(subject, ok, now) {
      if (ok) {
        await db.delete(notificationHealth).where(eq(notificationHealth.subject, subject))
        return { failures: 0, alerted: false }
      }
      const [row] = await db
        .insert(notificationHealth)
        .values({ subject, failures: 1, alerted: false, updatedAt: now })
        .onConflictDoUpdate({
          target: notificationHealth.subject,
          set: { failures: sql`${notificationHealth.failures} + 1`, updatedAt: now },
        })
        .returning()
      return { failures: row?.failures ?? 1, alerted: row?.alerted ?? false }
    },

    async markHealthAlerted(subject) {
      await db.update(notificationHealth).set({ alerted: true }).where(eq(notificationHealth.subject, subject))
    },
  }
}
