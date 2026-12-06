import type { createDb } from '@server/db/client'
import { indexerChecks } from '@server/db/schema'
import { generateUuidV7 } from '@server/kernel/domain/uuidv7'
import { and, asc, gte, isNull, lt } from 'drizzle-orm'
import type { IndexerChecksRepo } from '../ports'

type Db = ReturnType<typeof createDb>

export function createIndexerChecksRepo(db: Db): IndexerChecksRepo {
  return {
    async add(input) {
      const now = Date.now()
      await db.insert(indexerChecks).values({
        id: generateUuidV7(now),
        indexerId: input.indexerId,
        kind: input.kind,
        checkedAt: input.checkedAt,
        isOk: input.ok,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        resultCount: input.resultCount ?? null,
        message: input.message ?? null,
        createdAt: now,
        updatedAt: now,
      })
    },

    async listSince(since) {
      const rows = await db
        .select()
        .from(indexerChecks)
        .where(and(gte(indexerChecks.checkedAt, since), isNull(indexerChecks.deletedAt)))
        .orderBy(asc(indexerChecks.checkedAt))
      return rows.map((row) => ({
        indexerId: row.indexerId,
        kind: row.kind,
        checkedAt: row.checkedAt,
        ok: row.isOk,
        latencyMs: row.latencyMs,
        resultCount: row.resultCount,
        message: row.message,
      }))
    },

    /** Purges checks older than a week's history needs. */
    async deleteBefore(before) {
      await db.delete(indexerChecks).where(lt(indexerChecks.checkedAt, before))
    },
  }
}
