import type { createDb } from '@server/db/client'
import { importItems, importLists, importRefCache } from '@server/db/schema'
import type { ImportedItemState } from '@server/domain/imports'
import type {
  ImportItemsRepo,
  ImportListRecord,
  ImportListsRepo,
  ImportRefCache,
  ImportRefResolution,
  ImportSource,
} from '@server/usecases/ports'
import type { ImportListSyncResult } from '@shared/types'
import { and, count, eq, inArray, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

/** D1 binds at most 100 parameters per statement. */
const KEY_CHUNK = 90
const BATCH_CHUNK = 50

function sourceWhere(source: ImportSource) {
  return 'connectorId' in source
    ? eq(importItems.connectorId, source.connectorId)
    : eq(importItems.listId, source.listId)
}

export function createImportItemsRepo(db: Db): ImportItemsRepo {
  async function rows(source: ImportSource) {
    return db
      .select({
        id: importItems.id,
        mediaKey: importItems.mediaKey,
        status: importItems.status,
        requestState: importItems.requestState,
      })
      .from(importItems)
      .where(sourceWhere(source))
  }

  return {
    async list(source) {
      return new Map<string, ImportedItemState>(
        (await rows(source)).map((row) => [row.mediaKey, { status: row.status, requestState: row.requestState }]),
      )
    },

    async upsert(source, items, now) {
      const connectorId = 'connectorId' in source ? source.connectorId : null
      const listId = 'listId' in source ? source.listId : null
      const target = connectorId
        ? [importItems.connectorId, importItems.mediaKey]
        : [importItems.listId, importItems.mediaKey]
      const statements = items.map((item) =>
        db
          .insert(importItems)
          .values({
            id: crypto.randomUUID(),
            connectorId,
            listId,
            mediaKey: item.mediaKey,
            status: item.status,
            requestState: item.requestState,
            firstSeenAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target,
            set: { status: item.status, requestState: item.requestState, updatedAt: now },
          }),
      )
      for (let start = 0; start < statements.length; start += BATCH_CHUNK) {
        const [first, ...rest] = statements.slice(start, start + BATCH_CHUNK)
        if (first) await db.batch([first, ...rest])
      }
    },

    async count(source) {
      const counts = await db
        .select({ status: importItems.status, total: count() })
        .from(importItems)
        .where(sourceWhere(source))
        .groupBy(importItems.status)
      const of = (status: 'saved' | 'watched') => counts.find((row) => row.status === status)?.total ?? 0
      return { saved: of('saved'), watched: of('watched') }
    },

    async removeMissing(source, keep) {
      const kept = new Set(keep)
      const stale = (await rows(source)).filter((row) => !kept.has(row.mediaKey)).map((row) => row.id)
      for (let start = 0; start < stale.length; start += KEY_CHUNK) {
        await db.delete(importItems).where(inArray(importItems.id, stale.slice(start, start + KEY_CHUNK)))
      }
    },
  }
}

export function createImportListsRepo(db: Db): ImportListsRepo {
  return {
    async list(userId) {
      return (
        await db.select().from(importLists).where(eq(importLists.userId, userId)).orderBy(importLists.createdAt)
      ).map(toListRecord)
    },

    async get(userId, id) {
      const rows = await db
        .select()
        .from(importLists)
        .where(and(eq(importLists.userId, userId), eq(importLists.id, id)))
        .limit(1)
      return rows[0] ? toListRecord(rows[0]) : null
    },

    async create(record) {
      const rows = await db
        .insert(importLists)
        .values({
          id: record.id,
          userId: record.userId,
          provider: record.provider,
          externalId: record.externalId,
          url: record.url,
          title: record.title,
          frequency: record.frequency,
          policy: record.policy,
          itemCount: record.itemCount,
          inLibraryCount: record.inLibraryCount,
          lastSyncedAt: record.lastSyncedAt,
          lastError: record.lastError,
          lastResultJson: record.lastResult ? JSON.stringify(record.lastResult) : null,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })
        .onConflictDoNothing()
        .returning({ id: importLists.id })
      return rows.length > 0
    },

    async update(userId, id, input, now) {
      const rows = await db
        .update(importLists)
        .set({ ...input, updatedAt: now })
        .where(and(eq(importLists.userId, userId), eq(importLists.id, id)))
        .returning()
      return rows[0] ? toListRecord(rows[0]) : null
    },

    async delete(userId, id) {
      const rows = await db
        .delete(importLists)
        .where(and(eq(importLists.userId, userId), eq(importLists.id, id)))
        .returning({ id: importLists.id })
      return rows.length > 0
    },

    async listAll() {
      return (await db.select().from(importLists)).map(toListRecord)
    },

    async markSynced(id, input, now) {
      await db
        .update(importLists)
        .set(
          'error' in input
            ? { lastError: input.error, lastSyncedAt: now }
            : {
                title: input.title,
                itemCount: input.itemCount,
                inLibraryCount: input.inLibraryCount,
                lastResultJson: JSON.stringify(input.result),
                lastError: null,
                lastSyncedAt: now,
              },
        )
        .where(eq(importLists.id, id))
    },
  }
}

export function createImportRefCache(db: Db): ImportRefCache {
  return {
    async get(refs) {
      const found = new Map<string, ImportRefResolution>()
      for (let start = 0; start < refs.length; start += KEY_CHUNK) {
        const rows = await db
          .select({ ref: importRefCache.ref, mediaKey: importRefCache.mediaKey, resolvedAt: importRefCache.resolvedAt })
          .from(importRefCache)
          .where(inArray(importRefCache.ref, refs.slice(start, start + KEY_CHUNK)))
        for (const { ref, ...resolution } of rows) found.set(ref, resolution)
      }
      return found
    },

    async put(entries, now) {
      const saved = new Map<string, ImportRefResolution>()
      const statements = entries.map((entry) =>
        db
          .insert(importRefCache)
          .values({ ref: entry.ref, mediaKey: entry.mediaKey, resolvedAt: now })
          .onConflictDoUpdate({
            target: importRefCache.ref,
            set: {
              mediaKey: sql`coalesce(${importRefCache.mediaKey}, excluded.media_key)`,
              resolvedAt: sql`case when ${importRefCache.mediaKey} is null then excluded.resolved_at else ${importRefCache.resolvedAt} end`,
            },
          })
          .returning(),
      )
      for (let start = 0; start < statements.length; start += BATCH_CHUNK) {
        const [first, ...rest] = statements.slice(start, start + BATCH_CHUNK)
        if (first) {
          for (const rows of await db.batch([first, ...rest])) {
            for (const { ref, ...resolution } of rows) saved.set(ref, resolution)
          }
        }
      }
      return saved
    },
  }
}

function toListRecord(row: typeof importLists.$inferSelect): ImportListRecord {
  return {
    id: row.id,
    userId: row.userId,
    provider: row.provider,
    externalId: row.externalId,
    url: row.url,
    title: row.title,
    frequency: row.frequency,
    policy: row.policy,
    itemCount: row.itemCount,
    inLibraryCount: row.inLibraryCount,
    lastSyncedAt: row.lastSyncedAt,
    lastError: row.lastError,
    lastResult: row.lastResultJson ? (JSON.parse(row.lastResultJson) as ImportListSyncResult) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
