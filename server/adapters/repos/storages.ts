import type { createDb } from '@server/db/client'
import { type StorageRow, storages } from '@server/db/schema'
import type { StorageOptions, StorageRecord, StoragesRepo } from '@server/usecases/ports'
import { and, asc, count, eq, isNull, lt, ne, or } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createStoragesRepo(db: Db): StoragesRepo {
  return {
    async list(userId, input) {
      const where = and(eq(storages.userId, userId), isNull(storages.deletedAt))
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(storages)
          .where(where)
          .orderBy(asc(storages.createdAt), asc(storages.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize),
        db.select({ value: count() }).from(storages).where(where),
      ])
      return { items: rows.map(toRecord), total: totals[0]?.value ?? 0 }
    },

    async get(userId, id) {
      const rows = await db
        .select()
        .from(storages)
        .where(and(eq(storages.id, id), eq(storages.userId, userId), isNull(storages.deletedAt)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getEnabled(userId, id) {
      const rows = await db
        .select()
        .from(storages)
        .where(
          and(
            eq(storages.id, id),
            eq(storages.userId, userId),
            eq(storages.isEnabled, true),
            isNull(storages.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getDefault(userId) {
      const rows = await db
        .select()
        .from(storages)
        .where(
          and(
            eq(storages.userId, userId),
            eq(storages.isDefault, true),
            eq(storages.isEnabled, true),
            isNull(storages.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async create(input) {
      if (input.isDefault) {
        await db
          .update(storages)
          .set({ isDefault: false, updatedAt: input.updatedAt })
          .where(and(eq(storages.userId, input.userId), eq(storages.isDefault, true), isNull(storages.deletedAt)))
      }
      const row: StorageRow = {
        id: input.id,
        userId: input.userId,
        name: input.name,
        kind: input.kind,
        endpoint: input.endpoint,
        bucket: input.bucket,
        region: input.region,
        prefix: input.prefix,
        credentialsEncrypted: input.credentialsEncrypted,
        optionsJson: JSON.stringify(input.options),
        isDefault: input.isDefault,
        isEnabled: input.isEnabled,
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
        deletedAt: null,
      }
      await db.insert(storages).values(row)
      return toRecord(row)
    },

    async update(userId, id, expectedUpdatedAt, input) {
      const nextUpdatedAt = Math.max(Date.now(), expectedUpdatedAt + 1)
      if (input.isDefault) {
        await db
          .update(storages)
          .set({ isDefault: false, updatedAt: nextUpdatedAt })
          .where(
            and(
              eq(storages.userId, userId),
              eq(storages.isDefault, true),
              ne(storages.id, id),
              isNull(storages.deletedAt),
            ),
          )
      }
      const rows = await db
        .update(storages)
        .set({
          name: input.name,
          endpoint: input.endpoint,
          bucket: input.bucket,
          region: input.region,
          prefix: input.prefix,
          credentialsEncrypted: input.credentialsEncrypted,
          optionsJson: JSON.stringify(input.options),
          isDefault: input.isDefault,
          isEnabled: input.isEnabled,
          updatedAt: nextUpdatedAt,
        })
        .where(
          and(
            eq(storages.id, id),
            eq(storages.userId, userId),
            eq(storages.updatedAt, expectedUpdatedAt),
            isNull(storages.deletedAt),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async softDelete(userId, id, expectedUpdatedAt) {
      const now = Date.now()
      const where = and(
        eq(storages.id, id),
        eq(storages.userId, userId),
        isNull(storages.deletedAt),
        expectedUpdatedAt !== undefined ? eq(storages.updatedAt, expectedUpdatedAt) : undefined,
      )
      const rows = await db
        .update(storages)
        .set({
          deletedAt: now,
          updatedAt: now,
          isDefault: false,
          isEnabled: false,
        })
        .where(where)
        .returning({ id: storages.id })
      return rows.length > 0
    },

    async setHealth(userId, id, health) {
      const rows = await db
        .update(storages)
        .set({
          healthStatus: health.status,
          healthMessage: health.message,
          healthCheckedAt: health.checkedAt,
        })
        .where(
          and(
            eq(storages.id, id),
            eq(storages.userId, userId),
            isNull(storages.deletedAt),
            or(isNull(storages.healthCheckedAt), lt(storages.healthCheckedAt, health.checkedAt)),
          ),
        )
        .returning()
      if (rows[0]) return toRecord(rows[0])
      const current = await db
        .select()
        .from(storages)
        .where(and(eq(storages.id, id), eq(storages.userId, userId), isNull(storages.deletedAt)))
        .limit(1)
      return current[0] ? toRecord(current[0]) : null
    },
  }
}

function toRecord(row: StorageRow): StorageRecord {
  const parsed = JSON.parse(row.optionsJson || '{}') as Partial<StorageOptions>
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    kind: row.kind,
    endpoint: row.endpoint,
    bucket: row.bucket,
    region: row.region,
    prefix: row.prefix,
    credentialsEncrypted: row.credentialsEncrypted,
    options: {
      forcePathStyle: parsed.forcePathStyle !== false,
    },
    isDefault: row.isDefault,
    isEnabled: row.isEnabled,
    healthStatus: row.healthStatus,
    healthMessage: row.healthMessage,
    healthCheckedAt: row.healthCheckedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}
