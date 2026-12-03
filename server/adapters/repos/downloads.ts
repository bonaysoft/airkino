import type { createDb } from '@server/db/client'
import { downloads, requests, user } from '@server/db/schema'
import type { AdminDownloadFilter, DownloadRecord, DownloadStatus, DownloadsRepo } from '@server/usecases/ports'
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, notInArray, or, type SQL, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createDownloadsRepo(db: Db): DownloadsRepo {
  return {
    async findByIdempotency(userId, key) {
      const rows = await db
        .select()
        .from(downloads)
        .where(and(eq(downloads.userId, userId), eq(downloads.idempotencyKey, key)))
        .limit(1)
      return rows[0] ? mapDownload(rows[0]) : null
    },
    async create(record) {
      const rows = await db
        .insert(downloads)
        .values(toRow(record))
        .onConflictDoNothing()
        .returning({ id: downloads.id })
      return rows.length === 1
    },
    async get(userId, id) {
      const rows = await db
        .select()
        .from(downloads)
        .where(and(eq(downloads.userId, userId), eq(downloads.id, id)))
        .limit(1)
      return rows[0] ? mapDownload(rows[0]) : null
    },
    async findById(id) {
      const rows = await db.select().from(downloads).where(eq(downloads.id, id)).limit(1)
      return rows[0] ? mapDownload(rows[0]) : null
    },
    async listForMedia(mediaKeys, statuses) {
      if (mediaKeys.length === 0 || statuses.length === 0) return []
      const rows = await db
        .select()
        .from(downloads)
        .where(
          and(
            inArray(downloads.status, [...statuses]),
            eq(downloads.resourceKind, 'release'),
            inArray(downloads.resourceKey, [...mediaKeys]),
          ),
        )
        .orderBy(desc(downloads.createdAt), desc(downloads.id))
      return rows.map(mapDownload)
    },
    async getAssigned(downloaderId, id) {
      const rows = await db
        .select()
        .from(downloads)
        .where(and(eq(downloads.downloaderId, downloaderId), eq(downloads.id, id)))
        .limit(1)
      return rows[0] ? mapDownload(rows[0]) : null
    },
    async listOnNode(downloaderNodeId, statuses) {
      if (statuses.length === 0) return []
      const rows = await db
        .select()
        .from(downloads)
        .where(and(eq(downloads.downloaderNodeId, downloaderNodeId), inArray(downloads.status, [...statuses])))
      return rows.map(mapDownload)
    },
    async listAutoRoutedInQueue(downloaderId, limit) {
      const rows = await db
        .select()
        .from(downloads)
        .where(
          and(
            eq(downloads.downloaderId, downloaderId),
            eq(downloads.status, 'queued'),
            eq(downloads.autoRouted, true),
            isNull(downloads.downloaderNodeId),
          ),
        )
        .orderBy(downloads.createdAt, downloads.id)
        .limit(limit)
      return rows.map(mapDownload)
    },
    async listPausedBefore(before, limit) {
      const rows = await db
        .select()
        .from(downloads)
        .where(and(inArray(downloads.status, ['pausing', 'paused']), lt(downloads.suspensionCreatedAt, before)))
        .orderBy(downloads.suspensionCreatedAt)
        .limit(limit)
      return rows.map(mapDownload)
    },
    async listReconciliationCandidates(limit) {
      const rows = await db
        .select()
        .from(downloads)
        .where(
          or(
            and(isNotNull(downloads.externalTaskId), notInArray(downloads.status, ['completed', 'failed', 'canceled'])),
            and(
              inArray(downloads.status, ['submitting', 'submissionUnknown']),
              lt(downloads.updatedAt, new Date(Date.now() - 60_000).toISOString()),
            ),
          ),
        )
        .orderBy(downloads.updatedAt)
        .limit(limit)
      return rows.map(mapDownload)
    },
    async list(userId, input) {
      const where = and(eq(downloads.userId, userId), input.status ? eq(downloads.status, input.status) : undefined)
      const [items, totals] = await Promise.all([
        db
          .select()
          .from(downloads)
          .where(where)
          .orderBy(desc(downloads.createdAt), desc(downloads.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize),
        db.select({ value: count() }).from(downloads).where(where),
      ])
      return { items: items.map(mapDownload), total: totals[0]?.value ?? 0 }
    },
    async update(userId, id, expectedUpdatedAt, patch) {
      const { spec, ...values } = patch
      const updatedAt = nextRevision(expectedUpdatedAt)
      const rows = await db
        .update(downloads)
        .set({ ...values, specJson: spec ? JSON.stringify(spec) : undefined, updatedAt })
        .where(and(eq(downloads.userId, userId), eq(downloads.id, id), eq(downloads.updatedAt, expectedUpdatedAt)))
        .returning()
      return rows[0] ? mapDownload(rows[0]) : null
    },
    async delete(userId, id, expectedUpdatedAt) {
      const rows = await db
        .delete(downloads)
        .where(and(eq(downloads.userId, userId), eq(downloads.id, id), eq(downloads.updatedAt, expectedUpdatedAt)))
        .returning({ id: downloads.id })
      return rows.length === 1
    },
    async listByIdempotencyPrefix(userId, prefix, statuses) {
      const rows = await db
        .select()
        .from(downloads)
        .where(
          and(
            eq(downloads.userId, userId),
            sql`substr(${downloads.idempotencyKey}, 1, ${prefix.length}) = ${prefix}`,
            statuses ? inArray(downloads.status, [...statuses]) : undefined,
          ),
        )
        .orderBy(desc(downloads.createdAt))
      return rows.map(mapDownload)
    },
    async listAll(filter) {
      const where = and(
        adminFilter(filter),
        filter.statuses ? inArray(downloads.status, [...filter.statuses]) : undefined,
      )
      const [rows, totals] = await Promise.all([
        db
          .select({ download: downloads, ownerName: user.name })
          .from(downloads)
          .innerJoin(user, eq(user.id, downloads.userId))
          .where(where)
          .orderBy(desc(downloads.createdAt), desc(downloads.id))
          .limit(filter.pageSize)
          .offset((filter.page - 1) * filter.pageSize),
        db.select({ value: count() }).from(downloads).where(where),
      ])
      return {
        items: rows.map((row) => ({ ...mapDownload(row.download), ownerName: row.ownerName })),
        total: totals[0]?.value ?? 0,
      }
    },
    async findOwnedById(id) {
      const rows = await db
        .select({ download: downloads, ownerName: user.name })
        .from(downloads)
        .innerJoin(user, eq(user.id, downloads.userId))
        .where(eq(downloads.id, id))
        .limit(1)
      const row = rows[0]
      return row ? { ...mapDownload(row.download), ownerName: row.ownerName } : null
    },
    async countByStatus(filter) {
      const rows = await db
        .select({ status: downloads.status, value: count() })
        .from(downloads)
        .where(adminFilter(filter))
        .groupBy(downloads.status)
      return Object.fromEntries(rows.map((row) => [row.status, row.value])) as Partial<Record<DownloadStatus, number>>
    },
    async activityByDownloader(since) {
      const unfinished = sql`${downloads.status} NOT IN ('completed', 'failed', 'canceled')`
      const active = sql`${downloads.status} IN ('submitted', 'running', 'pausing', 'paused', 'resuming', 'canceling')`
      const rows = await db
        .select({
          downloaderId: downloads.downloaderId,
          activeCount: sql<number>`sum(CASE WHEN ${active} THEN 1 ELSE 0 END)`,
          unfinishedCount: sql<number>`sum(CASE WHEN ${unfinished} THEN 1 ELSE 0 END)`,
          downloadBps: sql<number>`sum(CASE WHEN ${downloads.status} = 'running' THEN ${downloads.downloadBps} ELSE 0 END)`,
          weekBytes: sql<number>`sum(CASE WHEN coalesce(${downloads.completedAt}, ${downloads.updatedAt}) >= ${since} THEN ${downloads.downloadedBytes} ELSE 0 END)`,
        })
        .from(downloads)
        .groupBy(downloads.downloaderId)
      return rows.map((row) => ({
        downloaderId: row.downloaderId,
        activeCount: Number(row.activeCount ?? 0),
        unfinishedCount: Number(row.unfinishedCount ?? 0),
        downloadBps: Number(row.downloadBps ?? 0),
        weekBytes: Number(row.weekBytes ?? 0),
      }))
    },
    async failUnfinished(downloaderId, error, now) {
      const rows = await db
        .update(downloads)
        .set({ status: 'failed', error, downloadBps: 0, storageUploadBps: 0, updatedAt: now })
        .where(and(eq(downloads.downloaderId, downloaderId), notInArray(downloads.status, FINISHED_STATUSES)))
        .returning()
      return rows.map(mapDownload)
    },
  }
}

/**
 * Who asked for a download: the requester of the earliest live request it fulfils, or else
 * the user who started it.
 */
const requesterId = sql`coalesce((SELECT ${requests.requestedByUserId} FROM ${requests} WHERE ${requests.downloadId} = ${downloads.id} AND ${requests.deletedAt} IS NULL ORDER BY ${requests.createdAt} LIMIT 1), ${downloads.userId})`

function adminFilter(filter: AdminDownloadFilter): SQL | undefined {
  return and(
    filter.downloaderId ? eq(downloads.downloaderId, filter.downloaderId) : undefined,
    filter.requesterId ? sql`${requesterId} = ${filter.requesterId}` : undefined,
  )
}

const FINISHED_STATUSES: DownloadRecord['status'][] = ['completed', 'failed', 'canceled']

function nextRevision(previous: string): string {
  const now = Date.now()
  const previousTime = Date.parse(previous)
  return new Date(Number.isNaN(previousTime) ? now : Math.max(now, previousTime + 1)).toISOString()
}

function mapDownload(row: typeof downloads.$inferSelect): DownloadRecord {
  return { ...row, spec: JSON.parse(row.specJson) as DownloadRecord['spec'] }
}

function toRow(record: DownloadRecord): typeof downloads.$inferInsert {
  const { spec, ...row } = record
  return { ...row, specJson: JSON.stringify(spec) }
}
