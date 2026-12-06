import type { createDb } from '@server/db/client'
import { createFailureStreaks } from '@server/db/failure-streaks'
import { type StorageRow, storages } from '@server/db/schema'
import type { StorageOptions, StorageRecord, StoragesRepo } from '@server/usecases/ports'
import { and, asc, count, eq, exists, isNull, lt, ne, or } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'

type Db = ReturnType<typeof createDb>

export function createStoragesRepo(db: Db): StoragesRepo {
  return {
    ...createFailureStreaks(db, storages),
    async list(input) {
      const where = isNull(storages.deletedAt)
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

    async listEnabled() {
      const rows = await db
        .select()
        .from(storages)
        .where(and(eq(storages.isEnabled, true), isNull(storages.deletedAt)))
        .orderBy(asc(storages.createdAt), asc(storages.id))
      return rows.map(toRecord)
    },

    async get(id) {
      const rows = await db
        .select()
        .from(storages)
        .where(and(eq(storages.id, id), isNull(storages.deletedAt)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getEnabled(id) {
      const rows = await db
        .select()
        .from(storages)
        .where(and(eq(storages.id, id), eq(storages.isEnabled, true), isNull(storages.deletedAt)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async getDefault() {
      const rows = await db
        .select()
        .from(storages)
        .where(and(eq(storages.isDefault, true), eq(storages.isEnabled, true), isNull(storages.deletedAt)))
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async create(input) {
      const row: StorageRow = {
        id: input.id,
        name: input.name,
        kind: input.kind,
        endpoint: input.endpoint,
        bucket: input.bucket,
        region: input.region,
        prefix: input.prefix,
        capacityBytes: input.capacityBytes,
        credentialsEncrypted: input.credentialsEncrypted,
        optionsJson: JSON.stringify(input.options),
        isDefault: input.isDefault,
        isEnabled: input.isEnabled,
        healthStatus: 'unknown',
        healthMessage: null,
        healthCheckedAt: null,
        failedCheckCount: 0,
        isFailureAlerted: false,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
        deletedAt: null,
      }
      const insert = db.insert(storages).values(row)
      if (input.isDefault) {
        await db.batch([clearDefault(db, input.updatedAt), insert])
      } else {
        await insert
      }
      return toRecord(row)
    },

    async update(id, expectedUpdatedAt, input) {
      const nextUpdatedAt = Math.max(Date.now(), expectedUpdatedAt + 1)
      const update = db
        .update(storages)
        .set({
          name: input.name,
          endpoint: input.endpoint,
          bucket: input.bucket,
          region: input.region,
          prefix: input.prefix,
          capacityBytes: input.capacityBytes,
          credentialsEncrypted: input.credentialsEncrypted,
          optionsJson: JSON.stringify(input.options),
          isDefault: input.isDefault,
          isEnabled: input.isEnabled,
          updatedAt: nextUpdatedAt,
        })
        .where(and(eq(storages.id, id), eq(storages.updatedAt, expectedUpdatedAt), isNull(storages.deletedAt)))
        .returning()
      const rows = input.isDefault
        ? (await db.batch([clearDefault(db, nextUpdatedAt, { id, expectedUpdatedAt }), update]))[1]
        : await update
      return rows[0] ? toRecord(rows[0]) : null
    },

    async softDelete(id, expectedUpdatedAt) {
      const now = Date.now()
      const where = and(
        eq(storages.id, id),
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

    async saveCredentials(id, credentialsEncrypted) {
      await db
        .update(storages)
        .set({ credentialsEncrypted })
        .where(and(eq(storages.id, id), isNull(storages.deletedAt)))
    },

    async setHealth(id, health) {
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
            isNull(storages.deletedAt),
            or(isNull(storages.healthCheckedAt), lt(storages.healthCheckedAt, health.checkedAt)),
          ),
        )
        .returning()
      if (rows[0]) return toRecord(rows[0])
      const current = await db
        .select()
        .from(storages)
        .where(and(eq(storages.id, id), isNull(storages.deletedAt)))
        .limit(1)
      return current[0] ? toRecord(current[0]) : null
    },
  }
}

/**
 * Clears the current live default so another storage can take it. When a storage is being
 * updated into the default, the clear applies only if that update's precondition still holds.
 */
function clearDefault(db: Db, updatedAt: number, target?: { id: string; expectedUpdatedAt: number }) {
  const candidate = alias(storages, 'candidate')
  return db
    .update(storages)
    .set({ isDefault: false, updatedAt })
    .where(
      and(
        eq(storages.isDefault, true),
        isNull(storages.deletedAt),
        target ? ne(storages.id, target.id) : undefined,
        target
          ? exists(
              db
                .select({ id: candidate.id })
                .from(candidate)
                .where(
                  and(
                    eq(candidate.id, target.id),
                    eq(candidate.updatedAt, target.expectedUpdatedAt),
                    isNull(candidate.deletedAt),
                  ),
                ),
            )
          : undefined,
      ),
    )
}

function toRecord(row: StorageRow): StorageRecord {
  const parsed = JSON.parse(row.optionsJson || '{}') as Partial<StorageOptions>
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    endpoint: row.endpoint,
    bucket: row.bucket,
    region: row.region,
    prefix: row.prefix,
    capacityBytes: row.capacityBytes ?? null,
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
