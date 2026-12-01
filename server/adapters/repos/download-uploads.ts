import type { createDb } from '@server/db/client'
import { type DownloadUploadRow, downloadUploads } from '@server/db/schema'
import type { DownloadUploadPartRecord, DownloadUploadRecord, DownloadUploadsRepo } from '@server/usecases/ports'
import { and, desc, eq, isNull } from 'drizzle-orm'

type Db = ReturnType<typeof createDb>

export function createDownloadUploadsRepo(db: Db): DownloadUploadsRepo {
  return {
    async create(record) {
      const rows = await db
        .insert(downloadUploads)
        .values(toRow(record))
        .onConflictDoNothing()
        .returning({ id: downloadUploads.id })
      return rows.length === 1
    },

    async get(downloadId, uploadId) {
      const rows = await db
        .select()
        .from(downloadUploads)
        .where(
          and(
            eq(downloadUploads.id, uploadId),
            eq(downloadUploads.downloadId, downloadId),
            isNull(downloadUploads.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async findByIdempotency(downloadId, idempotencyKey) {
      const rows = await db
        .select()
        .from(downloadUploads)
        .where(
          and(
            eq(downloadUploads.downloadId, downloadId),
            eq(downloadUploads.idempotencyKey, idempotencyKey),
            isNull(downloadUploads.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? toRecord(rows[0]) : null
    },

    async listByDownload(downloadId) {
      const rows = await db
        .select()
        .from(downloadUploads)
        .where(and(eq(downloadUploads.downloadId, downloadId), isNull(downloadUploads.deletedAt)))
        .orderBy(desc(downloadUploads.createdAt), desc(downloadUploads.id))
      return rows.map(toRecord)
    },

    async complete(downloadId, uploadId, expectedUpdatedAt, input) {
      const updatedAt = Math.max(Date.now(), expectedUpdatedAt + 1)
      const rows = await db
        .update(downloadUploads)
        .set({
          status: 'completed',
          completedPartsJson: JSON.stringify(input.parts),
          resultEtag: input.resultEtag,
          completedAt: input.completedAt,
          updatedAt,
        })
        .where(
          and(
            eq(downloadUploads.id, uploadId),
            eq(downloadUploads.downloadId, downloadId),
            eq(downloadUploads.updatedAt, expectedUpdatedAt),
            eq(downloadUploads.status, 'open'),
            isNull(downloadUploads.deletedAt),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },

    async cancel(downloadId, uploadId, expectedUpdatedAt, canceledAt) {
      const updatedAt = Math.max(Date.now(), expectedUpdatedAt + 1)
      const rows = await db
        .update(downloadUploads)
        .set({
          status: 'canceled',
          canceledAt,
          updatedAt,
        })
        .where(
          and(
            eq(downloadUploads.id, uploadId),
            eq(downloadUploads.downloadId, downloadId),
            eq(downloadUploads.updatedAt, expectedUpdatedAt),
            eq(downloadUploads.status, 'open'),
            isNull(downloadUploads.deletedAt),
          ),
        )
        .returning()
      return rows[0] ? toRecord(rows[0]) : null
    },
  }
}

function toRow(record: DownloadUploadRecord): typeof downloadUploads.$inferInsert {
  return {
    id: record.id,
    downloadId: record.downloadId,
    storageId: record.storageId,
    idempotencyKey: record.idempotencyKey,
    requestHash: record.requestHash,
    objectKey: record.objectKey,
    fileName: record.fileName,
    contentType: record.contentType,
    fileIdx: record.fileIdx,
    fileCount: record.fileCount,
    totalBytes: record.totalBytes,
    partSizeBytes: record.partSizeBytes,
    partCount: record.partCount,
    providerUploadId: record.providerUploadId,
    status: record.status,
    completedPartsJson: JSON.stringify(record.completedParts),
    resultEtag: record.resultEtag,
    expiresAt: record.expiresAt,
    completedAt: record.completedAt,
    canceledAt: record.canceledAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  }
}

function toRecord(row: DownloadUploadRow): DownloadUploadRecord {
  return {
    id: row.id,
    downloadId: row.downloadId,
    storageId: row.storageId,
    idempotencyKey: row.idempotencyKey,
    requestHash: row.requestHash,
    objectKey: row.objectKey,
    fileName: row.fileName,
    contentType: row.contentType,
    fileIdx: row.fileIdx,
    fileCount: row.fileCount,
    totalBytes: row.totalBytes,
    partSizeBytes: row.partSizeBytes,
    partCount: row.partCount,
    providerUploadId: row.providerUploadId,
    status: row.status,
    completedParts: JSON.parse(row.completedPartsJson || '[]') as DownloadUploadPartRecord[],
    resultEtag: row.resultEtag,
    expiresAt: row.expiresAt,
    completedAt: row.completedAt,
    canceledAt: row.canceledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt,
  }
}
