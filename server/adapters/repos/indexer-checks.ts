import type { createDb } from '@server/db/client'
import { indexerChecks } from '@server/db/schema'
import type { IndexerChecksRepo } from '@server/usecases/ports'
import { asc, gte, lt } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createIndexerChecksRepo(db: Db): IndexerChecksRepo {
  return {
    async add(input) {
      await db.insert(indexerChecks).values({
        id: crypto.randomUUID(),
        indexerId: input.indexerId,
        kind: input.kind,
        checkedAt: input.checkedAt,
        ok: input.ok,
        latencyMs: Math.max(0, Math.round(input.latencyMs)),
        resultCount: input.resultCount ?? null,
        message: input.message ?? null,
      })
    },

    async listSince(since) {
      const rows = await db
        .select()
        .from(indexerChecks)
        .where(gte(indexerChecks.checkedAt, since))
        .orderBy(asc(indexerChecks.checkedAt))
      return rows.map((row) => ({
        indexerId: row.indexerId,
        kind: row.kind,
        checkedAt: row.checkedAt,
        ok: row.ok,
        latencyMs: row.latencyMs,
        resultCount: row.resultCount,
        message: row.message,
      }))
    },

    async deleteBefore(before) {
      await db.delete(indexerChecks).where(lt(indexerChecks.checkedAt, before))
    },
  }
}
