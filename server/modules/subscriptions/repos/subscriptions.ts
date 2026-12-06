import type { createDb } from '@server/db/client'
import { jfMediaItems, type SubscriptionRow, subscriptionItems, subscriptions, user } from '@server/db/schema'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm'
import type { SubscriptionItemRecord, SubscriptionRecord, SubscriptionsRepo } from '../ports'

type Db = ReturnType<typeof createDb>

/** The D1 parameter limit, with room for the other conditions. */
const CHUNK = 90

export function createSubscriptionsRepo(db: Db): SubscriptionsRepo {
  async function byId(id: string): Promise<SubscriptionRecord | null> {
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.id, id)).limit(1)
    return row ? toRecord(row) : null
  }

  return {
    async listForUser(userId, sources) {
      const rows = await db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.userId, userId),
            sources?.length ? inArray(subscriptions.source, [...sources]) : undefined,
          ),
        )
        .orderBy(sql`${subscriptions.endedAt} IS NOT NULL`, desc(subscriptions.createdAt), asc(subscriptions.id))
      return rows.map(toRecord)
    },

    get: byId,

    async find(userId, source, sourceKey) {
      const [row] = await db
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.userId, userId),
            eq(subscriptions.source, source),
            eq(subscriptions.sourceKey, sourceKey),
          ),
        )
        .limit(1)
      return row ? toRecord(row) : null
    },

    async listLive(source, limit) {
      const rows = await db
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.source, source), isNull(subscriptions.endedAt)))
        .orderBy(asc(subscriptions.createdAt))
        .limit(limit)
      return rows.map(toRecord)
    },

    async findByList(listId) {
      const [row] = await db.select().from(subscriptions).where(eq(subscriptions.listId, listId)).limit(1)
      return row ? toRecord(row) : null
    },

    async listForConnector(connectorId) {
      const rows = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.connectorId, connectorId))
        .orderBy(asc(subscriptions.createdAt), asc(subscriptions.id))
      return rows.map(toRecord)
    },

    async keptItems(itemIds) {
      const kept = new Set<string>()
      // Each query names the chunk twice, so half the usual chunk keeps it within D1's limit.
      const size = CHUNK / 2
      for (let start = 0; start < itemIds.length; start += size) {
        const chunk = itemIds.slice(start, start + size)
        const [subjects, handled] = await Promise.all([
          db
            .selectDistinct({ id: jfMediaItems.id, rootId: jfMediaItems.rootId })
            .from(subscriptions)
            .innerJoin(jfMediaItems, eq(jfMediaItems.id, subscriptions.itemId))
            .where(
              and(
                isNull(subscriptions.endedAt),
                or(inArray(jfMediaItems.id, chunk), inArray(jfMediaItems.rootId, chunk)),
              ),
            ),
          db
            .selectDistinct({ id: jfMediaItems.id, rootId: jfMediaItems.rootId })
            .from(subscriptionItems)
            .innerJoin(subscriptions, eq(subscriptions.id, subscriptionItems.subscriptionId))
            .innerJoin(jfMediaItems, eq(jfMediaItems.id, subscriptionItems.itemId))
            .where(
              and(
                isNull(subscriptions.endedAt),
                or(inArray(jfMediaItems.id, chunk), inArray(jfMediaItems.rootId, chunk)),
              ),
            ),
        ])
        for (const row of [...subjects, ...handled]) {
          if (chunk.includes(row.id)) kept.add(row.id)
          else if (row.rootId && chunk.includes(row.rootId)) kept.add(row.rootId)
        }
      }
      return kept
    },

    async subscribe(record) {
      const ended = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.userId, record.userId),
            eq(subscriptions.source, record.source),
            eq(subscriptions.sourceKey, record.sourceKey),
            isNotNull(subscriptions.endedAt),
          ),
        )
      // One that had ended starts again with nothing handled.
      for (const row of ended) await db.delete(subscriptionItems).where(eq(subscriptionItems.subscriptionId, row.id))
      const [row] = await db
        .insert(subscriptions)
        .values(record)
        .onConflictDoUpdate({
          target: [subscriptions.userId, subscriptions.source, subscriptions.sourceKey],
          set: {
            action: record.action,
            scope: record.scope,
            bookFormats: record.bookFormats,
            itemId: sql`COALESCE(${record.itemId}, ${subscriptions.itemId})`,
            // A live subscription keeps its count; one that had ended starts again.
            newCount: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.newCount} ELSE 0 END`,
            checkedAt: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.checkedAt} ELSE NULL END`,
            createdAt: sql`CASE WHEN ${subscriptions.endedAt} IS NULL THEN ${subscriptions.createdAt} ELSE ${record.createdAt} END`,
            nextCheckAt: record.nextCheckAt,
            updatedAt: record.updatedAt,
            endedAt: null,
          },
        })
        .returning()
      return toRecord(row as SubscriptionRow)
    },

    async create(record) {
      const rows = await db.insert(subscriptions).values(record).onConflictDoNothing().returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async update(id, patch, now) {
      const rows = await db
        .update(subscriptions)
        .set({ ...patch, updatedAt: now })
        .where(eq(subscriptions.id, id))
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async remove(id) {
      const [row] = await db.delete(subscriptions).where(eq(subscriptions.id, id)).returning()
      return row ? toRecord(row) : null
    },

    async markSeen(id) {
      await db.update(subscriptions).set({ newCount: 0 }).where(eq(subscriptions.id, id))
    },

    async listDue(now, limit, sources) {
      const rows = await db
        .select({ subscription: subscriptions, role: user.role })
        .from(subscriptions)
        .innerJoin(user, eq(user.id, subscriptions.userId))
        .where(
          and(
            inArray(subscriptions.source, [...sources]),
            isNull(subscriptions.endedAt),
            isNotNull(subscriptions.nextCheckAt),
            lte(subscriptions.nextCheckAt, now),
          ),
        )
        .orderBy(asc(subscriptions.nextCheckAt), asc(subscriptions.id))
        .limit(limit)
      return rows.map((row) => ({ ...toRecord(row.subscription), memberIsAdmin: row.role === 'admin' }))
    },

    async recordCheck(id, check) {
      await db
        .update(subscriptions)
        .set({
          newCount: sql`${subscriptions.newCount} + ${check.added}`,
          checkedAt: check.checkedAt,
          nextCheckAt: check.nextCheckAt,
          ...(check.result !== undefined ? { lastResult: check.result } : {}),
          ...(check.error !== undefined ? { lastError: check.error } : {}),
        })
        .where(eq(subscriptions.id, id))
    },

    async items(subscriptionId) {
      const rows = await db
        .select({
          itemId: subscriptionItems.itemId,
          state: subscriptionItems.state,
          firstSeenAt: subscriptionItems.firstSeenAt,
        })
        .from(subscriptionItems)
        .where(eq(subscriptionItems.subscriptionId, subscriptionId))
      return new Map(rows.map((row): [string, SubscriptionItemRecord] => [row.itemId, row]))
    },

    async recordItems(subscriptionId, items, now) {
      // Four columns a row, under D1's hundred parameters.
      for (let start = 0; start < items.length; start += 20) {
        await db
          .insert(subscriptionItems)
          .values(
            items.slice(start, start + 20).map((item) => ({
              subscriptionId,
              itemId: item.itemId,
              state: item.state,
              firstSeenAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [subscriptionItems.subscriptionId, subscriptionItems.itemId],
            set: { state: sql`excluded.state` },
          })
      }
    },

    async forgetItemsExcept(subscriptionId, itemIds) {
      const keep = new Set(itemIds)
      const current = await db
        .select({ itemId: subscriptionItems.itemId })
        .from(subscriptionItems)
        .where(eq(subscriptionItems.subscriptionId, subscriptionId))
      const gone = current.map((row) => row.itemId).filter((id) => !keep.has(id))
      for (let start = 0; start < gone.length; start += CHUNK) {
        await db
          .delete(subscriptionItems)
          .where(
            and(
              eq(subscriptionItems.subscriptionId, subscriptionId),
              inArray(subscriptionItems.itemId, gone.slice(start, start + CHUNK)),
            ),
          )
      }
    },
  }
}

function toRecord(row: SubscriptionRow): SubscriptionRecord {
  return { ...row, lastResult: row.lastResult ?? null }
}
