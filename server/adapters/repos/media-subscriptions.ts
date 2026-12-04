import type { createDb } from '@server/db/client'
import { mediaSubscriptions } from '@server/db/schema'
import type { MediaSubscriptionRecord, MediaSubscriptionsRepo } from '@server/usecases/ports'
import { and, eq } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createMediaSubscriptionsRepo(db: Db): MediaSubscriptionsRepo {
  async function find(
    userId: string,
    subjectType: MediaSubscriptionRecord['subjectType'],
    subjectKey: string,
  ): Promise<MediaSubscriptionRecord | null> {
    const rows = await db
      .select()
      .from(mediaSubscriptions)
      .where(
        and(
          eq(mediaSubscriptions.userId, userId),
          eq(mediaSubscriptions.subjectType, subjectType),
          eq(mediaSubscriptions.subjectKey, subjectKey),
        ),
      )
      .limit(1)
    return rows[0] ? toSubscription(rows[0]) : null
  }

  return {
    async find(userId, subjectType, subjectKey) {
      return find(userId, subjectType, subjectKey)
    },

    async get(id) {
      const rows = await db.select().from(mediaSubscriptions).where(eq(mediaSubscriptions.id, id)).limit(1)
      return rows[0] ? toSubscription(rows[0]) : null
    },

    async upsertMusicCollection(userId, collectionId, input) {
      const row: typeof mediaSubscriptions.$inferInsert = {
        id: crypto.randomUUID(),
        userId,
        subjectType: 'music_collection',
        subjectKey: collectionId,
        configJson: '{}',
        enabled: true,
        lastEvaluatedAt: null,
        createdAt: input.now,
        updatedAt: input.now,
      }
      const rows = await db
        .insert(mediaSubscriptions)
        .values(row)
        .onConflictDoUpdate({
          target: [mediaSubscriptions.userId, mediaSubscriptions.subjectType, mediaSubscriptions.subjectKey],
          set: {
            configJson: '{}',
            enabled: true,
            updatedAt: input.now,
          },
        })
        .returning()
      return toSubscription(rows[0])
    },

    async disable(userId, id, now) {
      const rows = await db
        .update(mediaSubscriptions)
        .set({ enabled: false, updatedAt: now })
        .where(and(eq(mediaSubscriptions.id, id), eq(mediaSubscriptions.userId, userId)))
        .returning()
      return rows[0] ? toSubscription(rows[0]) : null
    },

    async markEvaluated(id, evaluatedAt) {
      await db
        .update(mediaSubscriptions)
        .set({ lastEvaluatedAt: evaluatedAt, updatedAt: evaluatedAt })
        .where(eq(mediaSubscriptions.id, id))
    },

    async listEnabledMusicCollections() {
      const rows = await db
        .select()
        .from(mediaSubscriptions)
        .where(and(eq(mediaSubscriptions.subjectType, 'music_collection'), eq(mediaSubscriptions.enabled, true)))
      return rows.map(toSubscription)
    },
  }
}

function toSubscription(row: typeof mediaSubscriptions.$inferSelect): MediaSubscriptionRecord {
  return {
    id: row.id,
    userId: row.userId,
    subjectType: row.subjectType,
    subjectKey: row.subjectKey,
    enabled: row.enabled,
    lastEvaluatedAt: row.lastEvaluatedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
