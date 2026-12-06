import type { createDb } from '@server/db/client'
import { downloads, type RequestRow, requests, user } from '@server/db/schema'
import type { RequestDisplay, RequestRecord, RequestsRepo } from '@server/usecases/ports'
import type { RejectionReason } from '@shared/fulfilment-rules'
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, type SQL, sql } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>
const MEDIA_KEY_CHUNK = 90

export function createRequestsRepo(db: Db): RequestsRepo {
  const selectRequests = () =>
    db
      .select({
        request: requests,
        requesterName: user.name,
        download: {
          id: downloads.id,
          userId: downloads.userId,
          status: downloads.status,
          downloadedBytes: downloads.downloadedBytes,
          totalBytes: downloads.totalBytes,
        },
      })
      .from(requests)
      .innerJoin(user, eq(user.id, requests.requestedByUserId))
      .leftJoin(downloads, eq(downloads.id, requests.downloadId))

  async function get(id: string): Promise<RequestRecord | null> {
    const rows = await selectRequests()
      .where(and(eq(requests.id, id), isNull(requests.deletedAt)))
      .limit(1)
    return rows[0] ? toRecord(rows[0]) : null
  }

  return {
    async create(input) {
      const rows = await db
        .insert(requests)
        .values({
          id: input.id,
          requestedByUserId: input.requestedByUserId,
          mediaKey: input.mediaKey,
          seasonNumber: input.seasonNumber,
          bookFormat: input.bookFormat ?? null,
          status: input.status ?? 'pending',
          subscriptionId: input.subscriptionId ?? null,
          displayJson: JSON.stringify(input.display),
          createdAt: input.createdAt,
          updatedAt: input.createdAt,
        })
        .onConflictDoNothing()
        .returning({ id: requests.id })
      return rows[0] ? get(rows[0].id) : null
    },

    get,

    async listMadeSince(requestedByUserId, since) {
      return db
        .select({ mediaKey: requests.mediaKey, createdAt: requests.createdAt })
        .from(requests)
        .where(
          and(
            eq(requests.requestedByUserId, requestedByUserId),
            gte(requests.createdAt, since),
            ne(requests.status, 'rejected'),
            isNull(requests.deletedAt),
          ),
        )
    },

    async countMadeSinceByUser(since) {
      const rows = await db
        .select({ userId: requests.requestedByUserId, value: count() })
        .from(requests)
        .where(and(gte(requests.createdAt, since), isNull(requests.deletedAt)))
        .groupBy(requests.requestedByUserId)
      return new Map(rows.map((row) => [row.userId, row.value]))
    },

    async list(input) {
      const filters: SQL[] = [isNull(requests.deletedAt)]
      if (input.requestedByUserId) filters.push(eq(requests.requestedByUserId, input.requestedByUserId))
      if (input.status) filters.push(eq(requests.status, input.status))
      if (input.group === 'active') filters.push(inArray(requests.status, ['pending', 'approved']))
      if (input.group === 'attention') {
        filters.push(
          eq(requests.status, 'approved'),
          or(and(isNull(requests.downloadId), isNotNull(requests.fulfilment)), eq(downloads.status, 'failed')) as SQL,
        )
      }
      const where = and(...filters)
      const [rows, totals] = await Promise.all([
        selectRequests()
          .where(where)
          .orderBy(
            ...(input.status === 'completed'
              ? [desc(requests.updatedAt), desc(requests.id)]
              : [desc(requests.createdAt), desc(requests.id)]),
          )
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize),
        db
          .select({ value: count() })
          .from(requests)
          .leftJoin(downloads, eq(downloads.id, requests.downloadId))
          .where(where),
      ])
      return { items: rows.map(toRecord), total: totals[0]?.value ?? 0 }
    },

    async transition(id, from, patch, now) {
      const rows = await db
        .update(requests)
        .set({ ...patch, updatedAt: now })
        .where(and(eq(requests.id, id), eq(requests.status, from), isNull(requests.deletedAt)))
        .returning({ id: requests.id })
      return rows[0] ? get(rows[0].id) : null
    },

    async attachDownload(id, downloadId, now, release) {
      const rows = await db
        .update(requests)
        .set({
          downloadId,
          status: 'approved',
          fulfilment: null,
          fulfilmentMessage: null,
          fulfilmentFound: null,
          fulfilmentRejectionsJson: null,
          ...(release
            ? {
                releaseTitle: release.title,
                releaseIndexer: release.indexerId,
                releaseGrade: release.grade,
                nextSearchAt: release.nextSearchAt,
                lastSearchedAt: now,
              }
            : { nextSearchAt: null }),
          updatedAt: now,
        })
        .where(
          and(eq(requests.id, id), inArray(requests.status, ['approved', 'completed']), isNull(requests.deletedAt)),
        )
        .returning({ id: requests.id })
      return rows.length === 1
    },

    async setFulfilment(id, { fulfilmentDetail, ...patch }, now) {
      await db
        .update(requests)
        .set({
          ...patch,
          fulfilmentFound: fulfilmentDetail?.found ?? null,
          fulfilmentRejectionsJson: fulfilmentDetail ? JSON.stringify(fulfilmentDetail.rejections) : null,
          updatedAt: now,
        })
        .where(and(eq(requests.id, id), isNull(requests.deletedAt)))
    },

    async withdrawForSubscription(subscriptionId, now) {
      const rows = await db
        .update(requests)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(requests.subscriptionId, subscriptionId),
            isNull(requests.deletedAt),
            or(
              eq(requests.status, 'pending'),
              and(
                eq(requests.status, 'approved'),
                or(
                  isNull(requests.downloadId),
                  sql`(SELECT ${downloads.status} FROM ${downloads} WHERE ${downloads.id} = ${requests.downloadId}) IN ('completed', 'failed', 'canceled')`,
                ),
              ),
            ),
          ),
        )
        .returning({ id: requests.id })
      return rows.map((row) => row.id)
    },

    async adoptForSubscription(subscriptionId, requestIds, now) {
      for (let start = 0; start < requestIds.length; start += MEDIA_KEY_CHUNK) {
        await db
          .update(requests)
          .set({ subscriptionId, updatedAt: now })
          .where(
            and(
              inArray(requests.id, requestIds.slice(start, start + MEDIA_KEY_CHUNK)),
              isNull(requests.subscriptionId),
              isNull(requests.deletedAt),
            ),
          )
      }
    },

    async listDue(now, limit) {
      const rows = await selectRequests()
        .where(
          and(
            isNull(requests.deletedAt),
            inArray(requests.status, ['approved', 'completed']),
            isNotNull(requests.nextSearchAt),
            lte(requests.nextSearchAt, now),
          ),
        )
        .orderBy(asc(requests.nextSearchAt))
        .limit(limit)
      return rows.map(toRecord)
    },

    async countFulfilledByIndexerSince(since) {
      const rows = await db
        .select({ indexerId: requests.releaseIndexer, value: count() })
        .from(requests)
        .where(and(isNotNull(requests.releaseIndexer), gte(requests.lastSearchedAt, since)))
        .groupBy(requests.releaseIndexer)
      return Object.fromEntries(rows.flatMap((row) => (row.indexerId ? [[row.indexerId, row.value]] : [])))
    },

    async completeForDownload(downloadId, now) {
      const rows = await db
        .update(requests)
        .set({ status: 'completed', updatedAt: now })
        .where(
          and(
            eq(requests.downloadId, downloadId),
            eq(requests.status, 'approved'),
            isNull(requests.seasonNumber),
            isNull(requests.deletedAt),
          ),
        )
        .returning({ id: requests.id })
      return rows.map((row) => row.id)
    },

    async moveDownload(fromDownloadId, toDownloadId, now) {
      await db
        .update(requests)
        .set({ downloadId: toDownloadId, updatedAt: now })
        .where(
          and(eq(requests.downloadId, fromDownloadId), eq(requests.status, 'approved'), isNull(requests.deletedAt)),
        )
    },

    async listForRequester(requestedByUserId, mediaKeys, options = {}) {
      if (mediaKeys.length === 0) return []
      // D1 binds at most 100 parameters, and a synced playlist can hold hundreds of songs.
      const found: RequestRecord[] = []
      const keys = [...new Set(mediaKeys)]
      for (let start = 0; start < keys.length; start += MEDIA_KEY_CHUNK) {
        const rows = await selectRequests().where(
          and(
            eq(requests.requestedByUserId, requestedByUserId),
            inArray(requests.mediaKey, keys.slice(start, start + MEDIA_KEY_CHUNK)),
            options.includeWithdrawn ? undefined : isNull(requests.deletedAt),
          ),
        )
        found.push(...rows.map(toRecord))
      }
      return found.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    },

    async listForItems(viewerUserId, mediaKeys) {
      if (mediaKeys.length === 0) return []
      const found: RequestRecord[] = []
      const keys = [...new Set(mediaKeys)]
      for (let start = 0; start < keys.length; start += MEDIA_KEY_CHUNK) {
        const rows = await selectRequests().where(
          and(
            inArray(requests.mediaKey, keys.slice(start, start + MEDIA_KEY_CHUNK)),
            isNull(requests.deletedAt),
            or(inArray(requests.status, ['pending', 'approved']), eq(requests.requestedByUserId, viewerUserId)),
          ),
        )
        found.push(...rows.map(toRecord))
      }
      const closed = (request: RequestRecord) => (request.status === 'pending' || request.status === 'approved' ? 0 : 1)
      return found.sort((a, b) => closed(a) - closed(b) || b.createdAt - a.createdAt || b.id.localeCompare(a.id))
    },

    async listOpenByKeyPrefix(prefixes) {
      if (prefixes.length === 0) return []
      const rows = await selectRequests().where(
        and(
          or(...prefixes.map((prefix) => sql`${requests.mediaKey} LIKE ${`${prefix}%`}`)),
          inArray(requests.status, ['pending', 'approved']),
          isNull(requests.deletedAt),
        ),
      )
      return rows.map(toRecord)
    },

    async listByDownloads(downloadIds) {
      if (downloadIds.length === 0) return []
      const rows = await selectRequests().where(
        and(inArray(requests.downloadId, [...downloadIds]), isNull(requests.deletedAt)),
      )
      return rows.map(toRecord)
    },

    async withdraw(id, requestedByUserId, now, statuses = ['pending']) {
      const rows = await db
        .update(requests)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(requests.id, id),
            eq(requests.requestedByUserId, requestedByUserId),
            inArray(requests.status, [...statuses]),
            isNull(requests.deletedAt),
          ),
        )
        .returning({ id: requests.id })
      return rows.length === 1
    },
  }
}

function toRecord(row: {
  request: RequestRow
  requesterName: string
  download: {
    id: string | null
    userId: string | null
    status: RequestRecord['status'] | string | null
    downloadedBytes: number | null
    totalBytes: number | null
  } | null
}): RequestRecord {
  const { request, download } = row
  return {
    id: request.id,
    requestedByUserId: request.requestedByUserId,
    requesterName: row.requesterName,
    mediaKey: request.mediaKey,
    seasonNumber: request.seasonNumber,
    bookFormat: request.bookFormat,
    status: request.status,
    rejectionReason: request.rejectionReason,
    downloadId: request.downloadId,
    download:
      download?.id && download.status
        ? {
            id: download.id,
            status: download.status as NonNullable<RequestRecord['download']>['status'],
            downloadedBytes: download.downloadedBytes ?? 0,
            totalBytes: download.totalBytes,
          }
        : null,
    downloadOwnerId: download?.id ? download.userId : null,
    display: JSON.parse(request.displayJson) as RequestDisplay,
    subscriptionId: request.subscriptionId,
    fulfilment: request.fulfilment,
    fulfilmentMessage: request.fulfilmentMessage,
    fulfilmentDetail:
      request.fulfilmentFound !== null
        ? {
            found: request.fulfilmentFound,
            rejections: JSON.parse(request.fulfilmentRejectionsJson ?? '[]') as RejectionReason[],
          }
        : null,
    lastSearchedAt: request.lastSearchedAt,
    nextSearchAt: request.nextSearchAt,
    nextAirDate: request.nextAirDate,
    release: request.releaseTitle
      ? { title: request.releaseTitle, indexerId: request.releaseIndexer, grade: request.releaseGrade }
      : null,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
  }
}
