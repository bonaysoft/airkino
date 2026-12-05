import type { createDb } from '@server/db/client'
import { type MusicChartSnapshotRow, musicChartSnapshots } from '@server/db/schema'
import type { MusicChartSnapshotRecord, MusicChartSnapshotsRepo } from '@server/usecases/ports'
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm'

const live = isNull(musicChartSnapshots.deletedAt)

function toRecord(row: MusicChartSnapshotRow): MusicChartSnapshotRecord {
  return {
    id: row.id,
    chartId: row.chartId,
    scope: row.scope,
    entries: row.entriesJson,
    totalResults: row.totalResults,
    refreshedAt: row.refreshedAt,
    nextRefreshAt: row.nextRefreshAt,
    lastErrorAt: row.lastErrorAt,
    consecutiveFailures: row.consecutiveFailures,
  }
}

export function createMusicChartSnapshotsRepo(db: ReturnType<typeof createDb>): MusicChartSnapshotsRepo {
  return {
    async get({ chartId, scope }) {
      const [row] = await db
        .select()
        .from(musicChartSnapshots)
        .where(and(eq(musicChartSnapshots.chartId, chartId), eq(musicChartSnapshots.scope, scope), live))
        .limit(1)
      return row ? toRecord(row) : null
    },

    async listKeys() {
      return db
        .select({ chartId: musicChartSnapshots.chartId, scope: musicChartSnapshots.scope })
        .from(musicChartSnapshots)
        .where(live)
    },

    async listDue(now, limit) {
      if (limit <= 0) return []
      const rows = await db
        .select()
        .from(musicChartSnapshots)
        .where(and(lte(musicChartSnapshots.nextRefreshAt, now), live))
        .orderBy(asc(musicChartSnapshots.nextRefreshAt))
        .limit(limit)
      return rows.map(toRecord)
    },

    async save({ id, chartId, scope, entries, totalResults, refreshedAt, nextRefreshAt, now }) {
      await db
        .insert(musicChartSnapshots)
        .values({
          id,
          chartId,
          scope,
          entriesJson: entries,
          totalResults,
          refreshedAt,
          nextRefreshAt,
          lastErrorAt: null,
          consecutiveFailures: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        })
        .onConflictDoUpdate({
          target: [musicChartSnapshots.chartId, musicChartSnapshots.scope],
          targetWhere: live,
          set: {
            entriesJson: entries,
            totalResults,
            refreshedAt,
            nextRefreshAt,
            lastErrorAt: null,
            consecutiveFailures: 0,
            updatedAt: now,
          },
        })
    },

    async recordFailure({ chartId, scope, nextRefreshAt, failedAt }) {
      await db
        .update(musicChartSnapshots)
        .set({
          lastErrorAt: failedAt,
          consecutiveFailures: sql`${musicChartSnapshots.consecutiveFailures} + 1`,
          nextRefreshAt,
          updatedAt: failedAt,
        })
        .where(and(eq(musicChartSnapshots.chartId, chartId), eq(musicChartSnapshots.scope, scope), live))
    },
  }
}
