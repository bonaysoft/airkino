import type { createDb } from '@server/db/client'
import { type MusicChartSnapshotRow, musicChartSnapshots } from '@server/db/schema'
import type { MusicChartSnapshotRecord, MusicChartSnapshotsRepo } from '@server/usecases/ports'
import { and, asc, eq, gte, isNull, lt, lte, or, sql } from 'drizzle-orm'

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
    lastReadAt: row.lastReadAt,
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

    async listDue(now, limit, readSince, core) {
      if (limit <= 0) return []
      const keepWarm = core.map(({ chartId, scope }) =>
        and(eq(musicChartSnapshots.chartId, chartId), eq(musicChartSnapshots.scope, scope)),
      )
      const rows = await db
        .select()
        .from(musicChartSnapshots)
        .where(
          and(
            lte(musicChartSnapshots.nextRefreshAt, now),
            live,
            or(gte(musicChartSnapshots.lastReadAt, readSince), ...keepWarm),
          ),
        )
        .orderBy(
          asc(
            sql`case when ${musicChartSnapshots.refreshedAt} is null and ${musicChartSnapshots.lastReadAt} is not null then 0 else 1 end`,
          ),
          asc(musicChartSnapshots.nextRefreshAt),
        )
        .limit(limit)
      return rows.map(toRecord)
    },

    async enqueue({ chartId, scope }, id, now) {
      await db
        .insert(musicChartSnapshots)
        .values({
          id,
          chartId,
          scope,
          entriesJson: [],
          totalResults: 0,
          nextRefreshAt: now,
          lastReadAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [musicChartSnapshots.chartId, musicChartSnapshots.scope],
          targetWhere: live,
          set: { lastReadAt: sql`max(coalesce(${musicChartSnapshots.lastReadAt}, 0), ${now})` },
        })
    },

    async markRead({ chartId, scope }, now) {
      await db
        .update(musicChartSnapshots)
        .set({ lastReadAt: now })
        .where(
          and(
            eq(musicChartSnapshots.chartId, chartId),
            eq(musicChartSnapshots.scope, scope),
            live,
            or(isNull(musicChartSnapshots.lastReadAt), lt(musicChartSnapshots.lastReadAt, now)),
          ),
        )
    },

    async save({ id, chartId, scope, entries, totalResults, refreshedAt, nextRefreshAt, lastReadAt, now }) {
      await db
        .insert(musicChartSnapshots)
        .values({
          id,
          chartId,
          scope,
          entriesJson: entries,
          totalResults,
          refreshedAt,
          lastReadAt,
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
            lastReadAt:
              lastReadAt === undefined
                ? undefined
                : sql`max(coalesce(${musicChartSnapshots.lastReadAt}, 0), ${lastReadAt})`,
            nextRefreshAt,
            lastErrorAt: null,
            consecutiveFailures: 0,
            updatedAt: now,
          },
        })
    },

    async recordFailure({ id, chartId, scope, nextRefreshAt, failedAt, lastReadAt }) {
      await db
        .insert(musicChartSnapshots)
        .values({
          id,
          chartId,
          scope,
          nextRefreshAt,
          lastReadAt,
          entriesJson: [],
          totalResults: 0,
          refreshedAt: null,
          lastErrorAt: failedAt,
          consecutiveFailures: 1,
          createdAt: failedAt,
          updatedAt: failedAt,
        })
        .onConflictDoUpdate({
          target: [musicChartSnapshots.chartId, musicChartSnapshots.scope],
          targetWhere: live,
          set: {
            lastErrorAt: failedAt,
            consecutiveFailures: sql`${musicChartSnapshots.consecutiveFailures} + 1`,
            nextRefreshAt,
            updatedAt: failedAt,
            lastReadAt:
              lastReadAt === undefined
                ? undefined
                : sql`max(coalesce(${musicChartSnapshots.lastReadAt}, 0), ${lastReadAt})`,
          },
          setWhere: lte(musicChartSnapshots.updatedAt, failedAt),
        })
    },
  }
}
