import type { createDb } from '@server/db/client'
import { storageScans } from '@server/db/schema'
import type { StorageScanRecord, StorageScansRepo } from '@server/usecases/ports'
import { and, asc, count, desc, eq, inArray, isNull, lt } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createStorageScansRepo(db: Db): StorageScansRepo {
  return {
    async create(record) {
      await db.insert(storageScans).values(record)
    },

    async get(id) {
      const [row] = await db
        .select()
        .from(storageScans)
        .where(and(eq(storageScans.id, id), isNull(storageScans.deletedAt)))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async list(input) {
      const where = isNull(storageScans.deletedAt)
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(storageScans)
          .where(where)
          .orderBy(desc(storageScans.createdAt), asc(storageScans.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize),
        db.select({ total: count() }).from(storageScans).where(where),
      ])
      return { items: rows.map(toRecord), total: totals[0]?.total ?? 0 }
    },

    async update(id, expectedUpdatedAt, patch) {
      const [row] = await db
        .update(storageScans)
        .set(patch)
        .where(
          and(eq(storageScans.id, id), eq(storageScans.updatedAt, expectedUpdatedAt), isNull(storageScans.deletedAt)),
        )
        .returning()
      return row ? toRecord(row) : null
    },

    async listStalled(before, limit) {
      const rows = await db
        .select()
        .from(storageScans)
        .where(
          and(
            inArray(storageScans.status, ['queued', 'running']),
            lt(storageScans.updatedAt, before),
            isNull(storageScans.deletedAt),
          ),
        )
        .orderBy(asc(storageScans.updatedAt))
        .limit(limit)
      return rows.map(toRecord)
    },
  }
}

function toRecord(row: typeof storageScans.$inferSelect): StorageScanRecord {
  return {
    id: row.id,
    storageId: row.storageId,
    requestedByUserId: row.requestedByUserId,
    path: row.path,
    collectionType: row.collectionType,
    status: row.status,
    cursor: row.cursor,
    addedCount: row.addedCount,
    updatedCount: row.updatedCount,
    failedCount: row.failedCount,
    unidentifiedCount: row.unidentifiedCount,
    lastError: row.lastError,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
