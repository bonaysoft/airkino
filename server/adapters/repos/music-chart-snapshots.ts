import type { createDb } from '@server/db/client'
import { dispatchLanes, type MusicChartSnapshotRow, musicChartSnapshots } from '@server/db/schema'
import type { MusicChartSnapshotRecord, MusicChartSnapshotsRepo } from '@server/usecases/ports'
import { and, asc, eq, gt, gte, isNull, lt, lte, notExists, or, sql } from 'drizzle-orm'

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

    async listDue(now, limit, readSince, laneKey) {
      if (limit <= 0) return []
      const at = new Date(now).toISOString()
      const blocked = db
        .select({ key: dispatchLanes.key })
        .from(dispatchLanes)
        .where(
          and(
            eq(dispatchLanes.key, laneKey),
            or(gt(dispatchLanes.leaseExpiresAt, at), gt(dispatchLanes.nextAllowedAt, at)),
          ),
        )
      return db
        .select({ chartId: musicChartSnapshots.chartId, scope: musicChartSnapshots.scope })
        .from(musicChartSnapshots)
        .where(
          and(
            lte(musicChartSnapshots.nextRefreshAt, now),
            live,
            gte(musicChartSnapshots.lastReadAt, readSince),
            notExists(blocked),
          ),
        )
        .orderBy(
          asc(sql`case when ${musicChartSnapshots.refreshedAt} is null then 0 else 1 end`),
          asc(musicChartSnapshots.nextRefreshAt),
        )
        .limit(limit)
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
