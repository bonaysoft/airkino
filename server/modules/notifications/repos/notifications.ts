import type { createDb } from '@server/db/client'
import { notificationChannels, notificationDeliveries } from '@server/db/schema'
import { and, asc, count, eq, gte, isNull, lte } from 'drizzle-orm'
import type { NotificationPayload } from '../domain/notifications'
import type { NotificationChannelRecord, NotificationDeliveryRecord, NotificationsRepo } from '../ports'

type Db = ReturnType<typeof createDb>

const liveChannel = isNull(notificationChannels.deletedAt)
const liveDelivery = isNull(notificationDeliveries.deletedAt)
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
        .where(and(isNull(notificationChannels.userId), liveChannel))
        .orderBy(asc(notificationChannels.createdAt), asc(notificationChannels.id))
      return rows.map(toChannel)
    },

    async getChannel(id) {
      const [row] = await db
        .select()
        .from(notificationChannels)
        .where(and(eq(notificationChannels.id, id), liveChannel))
      return row ? toChannel(row) : null
    },

    async getMemberChannel(userId) {
      const [row] = await db
        .select()
        .from(notificationChannels)
        .where(and(eq(notificationChannels.userId, userId), liveChannel))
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
      const now = Date.now()
      await db
        .update(notificationChannels)
        .set({ updatedAt: now, deletedAt: now })
        .where(and(eq(notificationChannels.id, id), liveChannel))
      // What was still on its way to the channel goes with it.
      await db
        .update(notificationDeliveries)
        .set({ updatedAt: now, deletedAt: now })
        .where(
          and(eq(notificationDeliveries.channelId, id), eq(notificationDeliveries.status, 'pending'), liveDelivery),
        )
    },

    async recordChannelResult(id, result, now) {
      await db
        .update(notificationChannels)
        .set(
          result.ok
            ? { lastSentAt: now, lastError: null, updatedAt: now }
            : { lastError: result.error, updatedAt: now },
        )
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

    async createDelivery(record) {
      const rows = await db
        .insert(notificationDeliveries)
        .values({ ...record, payload: { ...record.payload }, updatedAt: record.createdAt })
        .onConflictDoNothing({ target: notificationDeliveries.id })
        .returning({ id: notificationDeliveries.id })
      return rows.length > 0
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
            liveDelivery,
          ),
        )
        .limit(1)
      return row ? toDelivery(row) : null
    },

    async updateDeliveryPayload(id, payload) {
      await db
        .update(notificationDeliveries)
        .set({ payload: { ...payload }, updatedAt: Date.now() })
        .where(eq(notificationDeliveries.id, id))
    },

    async getDelivery(id) {
      const [row] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id))
      return row ? toDelivery(row) : null
    },

    async claimDelivery(id) {
      const rows = await db
        .update(notificationDeliveries)
        .set({ status: 'sending', updatedAt: Date.now() })
        .where(and(eq(notificationDeliveries.id, id), eq(notificationDeliveries.status, 'pending')))
        .returning({ id: notificationDeliveries.id })
      return rows.length > 0
    },

    async finishDelivery(id, patch) {
      await db
        .update(notificationDeliveries)
        .set({ ...patch, updatedAt: Date.now() })
        .where(eq(notificationDeliveries.id, id))
    },

    async listDueDeliveries(before, limit) {
      const rows = await db
        .select()
        .from(notificationDeliveries)
        .where(
          and(
            eq(notificationDeliveries.status, 'pending'),
            lte(notificationDeliveries.deliverAfter, before),
            liveDelivery,
          ),
        )
        .orderBy(asc(notificationDeliveries.deliverAfter))
        .limit(limit)
      return rows.map(toDelivery)
    },
  }
}
