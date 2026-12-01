import type { ArchivedFile } from '@server/domain/media-file'
import { generateUuidV7 } from '@server/domain/uuidv7'
import { type DownloadUploadTokenClaims, UploadTokenScopeMismatchError } from '@server/security/download-upload-token'
import type { DownloadUploadPartGrant, DownloadUploadSession, StorageKind } from '@shared/types'
import type { Deps } from './deps'
import { releaseDownloadStream } from './download-streams'
import { hashSecret } from './identity'
import { indexCompletedUpload } from './media-files'
import { type DownloadRecord, type DownloadUploadPartRecord, type DownloadUploadRecord, StaleWriteError } from './ports'
import { settleRequestForDownload } from './requests'
import {
  IdempotencyConflictError,
  ResourceConflictError,
  ResourceNotFoundError,
  ResourceUnavailableError,
} from './resource-errors'
import { resolveStorageConfig } from './storages'

const DEFAULT_PART_SIZE_BYTES = 8 * 1024 * 1024
const MAX_PART_SIZE_BYTES = 100 * 1024 * 1024
const MAX_INITIAL_GRANTS = 10
const DEFAULT_GRANT_TTL_SECONDS = 900
const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000

export interface CreateDownloadUploadInput {
  downloadId: string
  fileName: string
  contentType?: string | null
  totalBytes: number
  partSizeBytes?: number
  /** The file's position in its torrent's info dictionary, when it comes from a torrent. */
  fileIdx?: number | null
  /** How many files the download archives; the download completes once that many uploads are complete. */
  fileCount?: number
}

export function downloadUploadEtag(record: Pick<DownloadUploadRecord, 'id' | 'updatedAt'>): string {
  return `"download-upload-${record.id}-${record.updatedAt}"`
}

export async function createDownloadUpload(
  deps: Deps,
  credentialsSecret: string,
  claims: DownloadUploadTokenClaims,
  idempotencyKey: string | undefined,
  input: CreateDownloadUploadInput,
): Promise<{ session: DownloadUploadSession; replayed: boolean }> {
  if (claims.downloadId !== input.downloadId) {
    throw new UploadTokenScopeMismatchError()
  }
  const uploadsRepo = requireDownloadUploadsRepo(deps)
  const download = await deps.downloadsRepo.get(claims.userId, input.downloadId)
  if (!download) throw new ResourceNotFoundError('Download not found.')
  if (download.storageId !== claims.storageId) {
    throw new UploadTokenScopeMismatchError()
  }
  if (download.status === 'completed' || download.status === 'canceled' || download.status === 'failed') {
    throw new ResourceConflictError('Upload sessions cannot be created for terminal downloads.')
  }

  const normalizedPartSize = normalizePartSize(input.partSizeBytes, input.totalBytes)
  const requestHash = idempotencyKey
    ? await hashSecret(
        JSON.stringify({
          fileName: input.fileName.trim(),
          contentType: input.contentType?.trim() || null,
          totalBytes: input.totalBytes,
          partSizeBytes: normalizedPartSize,
          fileIdx: input.fileIdx ?? null,
          fileCount: input.fileCount ?? null,
        }),
      )
    : null

  if (idempotencyKey) {
    const existing = await uploadsRepo.findByIdempotency(input.downloadId, idempotencyKey)
    if (existing) {
      if (existing.requestHash !== requestHash) throw new IdempotencyConflictError()
      const { config } = await resolveStorageConfig(deps, credentialsSecret, existing.storageId)
      const gateway = requireStorageGateway(deps, config.kind)
      const parts =
        existing.status === 'open'
          ? await presignPartBatch(
              gateway,
              config,
              existing,
              range(1, Math.min(existing.partCount, MAX_INITIAL_GRANTS)),
            )
          : []
      return { session: toSession(existing, parts), replayed: true }
    }
  }

  const { record: storage, config } = await resolveStorageConfig(deps, credentialsSecret, claims.storageId)
  const gateway = requireStorageGateway(deps, config.kind)

  const sanitizedFileName = sanitizeFileName(input.fileName)
  const objectKey = buildObjectKey(config.prefix, input.downloadId, sanitizedFileName)
  const createdUpload = await gateway.createMultipartUpload(config, {
    objectKey,
    fileName: sanitizedFileName,
    totalBytes: input.totalBytes,
    partSizeBytes: normalizedPartSize,
    contentType: input.contentType?.trim() || null,
  })
  const effectivePartSize = createdUpload.partSizeBytes ?? normalizedPartSize
  const partCount = createdUpload.partCount ?? Math.max(1, Math.ceil(input.totalBytes / effectivePartSize))

  const now = Date.now()
  const isInstant = createdUpload.instant === true
  const record: DownloadUploadRecord = {
    id: generateUuidV7(now),
    downloadId: input.downloadId,
    storageId: claims.storageId,
    idempotencyKey: idempotencyKey ?? null,
    requestHash,
    objectKey,
    fileName: sanitizedFileName,
    contentType: input.contentType?.trim() || null,
    fileIdx: input.fileIdx ?? null,
    fileCount: input.fileCount ?? null,
    totalBytes: input.totalBytes,
    partSizeBytes: effectivePartSize,
    partCount,
    providerUploadId: createdUpload.providerUploadId,
    status: isInstant ? 'completed' : 'open',
    completedParts: [],
    resultEtag: isInstant ? (createdUpload.resultEtag ?? null) : null,
    expiresAt: createdUpload.expiresAt ?? now + UPLOAD_SESSION_TTL_MS,
    completedAt: isInstant ? now : null,
    canceledAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  }

  const created = await uploadsRepo.create(record)
  if (!created && idempotencyKey) {
    const raced = await uploadsRepo.findByIdempotency(input.downloadId, idempotencyKey)
    if (!raced || raced.requestHash !== requestHash) throw new IdempotencyConflictError()
    const parts =
      raced.status === 'open'
        ? await presignPartBatch(gateway, config, raced, range(1, Math.min(raced.partCount, MAX_INITIAL_GRANTS)))
        : []
    return { session: toSession(raced, parts), replayed: true }
  }

  if (isInstant) {
    await completeDownloadIfArchived(deps, claims.userId, download, storage.bucket, now)
    await indexCompletedUpload(deps, credentialsSecret, archivedFile(download, record))
    return { session: toSession(record, []), replayed: false }
  }

  await deps.downloadsRepo.update(claims.userId, download.id, download.updatedAt, {
    status: 'running',
    stage: 'uploading',
    totalBytes: download.totalBytes ?? input.totalBytes,
    resultName: download.resultName ?? sanitizedFileName,
  })

  const parts = createdUpload.initialParts
    ? createdUpload.initialParts.slice(0, MAX_INITIAL_GRANTS)
    : await presignPartBatch(gateway, config, record, range(1, Math.min(partCount, MAX_INITIAL_GRANTS)))
  return { session: toSession(record, parts), replayed: false }
}

export async function getDownloadUpload(
  deps: Deps,
  claims: DownloadUploadTokenClaims,
  downloadId: string,
  uploadId: string,
): Promise<DownloadUploadSession> {
  const { upload } = await loadScopedUpload(deps, claims, downloadId, uploadId)
  return toSession(upload)
}

export async function createDownloadUploadPartGrants(
  deps: Deps,
  credentialsSecret: string,
  claims: DownloadUploadTokenClaims,
  downloadId: string,
  uploadId: string,
  partNumbers: number[],
): Promise<{ uploadId: string; grants: DownloadUploadPartGrant[] }> {
  const { upload } = await loadScopedUpload(deps, claims, downloadId, uploadId)
  if (upload.status !== 'open') {
    throw new ResourceConflictError(`Cannot issue part grants for a ${upload.status} upload session.`)
  }
  const uniqueParts = [...new Set(partNumbers)].sort((a, b) => a - b)
  for (const partNumber of uniqueParts) {
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > upload.partCount) {
      throw new ResourceConflictError(`Part number ${partNumber} is out of range (1..${upload.partCount}).`)
    }
  }
  const { config } = await resolveStorageConfig(deps, credentialsSecret, upload.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  const grants = await presignPartBatch(gateway, config, upload, uniqueParts)
  return { uploadId: upload.id, grants }
}

export async function completeDownloadUpload(
  deps: Deps,
  credentialsSecret: string,
  claims: DownloadUploadTokenClaims,
  downloadId: string,
  uploadId: string,
  parts: DownloadUploadPartRecord[],
): Promise<{ session: DownloadUploadSession; created: boolean }> {
  const { download, upload } = await loadScopedUpload(deps, claims, downloadId, uploadId)
  if (upload.status === 'completed') {
    return { session: toSession(upload), created: false }
  }
  if (upload.status === 'canceled') {
    throw new ResourceConflictError('Cannot complete a canceled upload session.')
  }

  const { record: storage, config } = await resolveStorageConfig(deps, credentialsSecret, upload.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  const completedResult = await gateway.completeMultipartUpload(config, {
    objectKey: upload.objectKey,
    providerUploadId: upload.providerUploadId,
    parts,
  })

  const now = Date.now()
  const uploadsRepo = requireDownloadUploadsRepo(deps)
  const updatedUpload = await uploadsRepo.complete(downloadId, uploadId, upload.updatedAt, {
    parts,
    resultEtag: completedResult.etag,
    completedAt: now,
  })
  if (!updatedUpload) throw new StaleWriteError()

  await completeDownloadIfArchived(deps, claims.userId, download, storage.bucket, now)
  await indexCompletedUpload(deps, credentialsSecret, archivedFile(download, updatedUpload))

  return { session: toSession(updatedUpload), created: true }
}

/**
 * Completes the download once every file it archives is uploaded: as many
 * uploads as the largest fileCount its uploads declared (one when none did).
 * The download's result is its first archived file; its sizes cover them all.
 */
async function completeDownloadIfArchived(
  deps: Deps,
  userId: string,
  download: DownloadRecord,
  bucket: string,
  now: number,
): Promise<void> {
  const uploads = await requireDownloadUploadsRepo(deps).listByDownload(download.id)
  const live = uploads.filter((upload) => upload.status !== 'canceled')
  const archived = live
    .filter((upload) => upload.status === 'completed')
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const expected = Math.max(1, ...live.map((upload) => upload.fileCount ?? 1))
  const [primary] = archived
  if (!primary || archived.length < expected) return

  const archivedBytes = archived.reduce((sum, upload) => sum + upload.totalBytes, 0)
  const completed = await deps.downloadsRepo.update(userId, download.id, download.updatedAt, {
    status: 'completed',
    stage: 'uploading',
    downloadedBytes: Math.max(download.downloadedBytes, archivedBytes),
    storageUploadedBytes: archivedBytes,
    totalBytes: archivedBytes,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: primary.objectKey,
    resultName: primary.fileName,
    resultTargetFolder: bucket,
    completedAt: new Date(now).toISOString(),
  })
  if (completed) await releaseDownloadStream(deps, completed)
  await settleRequestForDownload(deps, completed)
}

export async function cancelDownloadUpload(
  deps: Deps,
  credentialsSecret: string,
  claims: DownloadUploadTokenClaims,
  downloadId: string,
  uploadId: string,
): Promise<{ session: DownloadUploadSession; created: boolean }> {
  const { upload } = await loadScopedUpload(deps, claims, downloadId, uploadId)
  if (upload.status === 'canceled') {
    return { session: toSession(upload), created: false }
  }
  if (upload.status === 'completed') {
    throw new ResourceConflictError('Cannot cancel a completed upload session.')
  }

  const { config } = await resolveStorageConfig(deps, credentialsSecret, upload.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  await gateway.abortMultipartUpload(config, {
    objectKey: upload.objectKey,
    providerUploadId: upload.providerUploadId,
  })

  const uploadsRepo = requireDownloadUploadsRepo(deps)
  const updatedUpload = await uploadsRepo.cancel(downloadId, uploadId, upload.updatedAt, Date.now())
  if (!updatedUpload) throw new StaleWriteError()
  return { session: toSession(updatedUpload), created: true }
}

async function loadScopedUpload(deps: Deps, claims: DownloadUploadTokenClaims, downloadId: string, uploadId: string) {
  if (claims.downloadId !== downloadId) {
    throw new UploadTokenScopeMismatchError()
  }
  const download = await deps.downloadsRepo.get(claims.userId, downloadId)
  if (!download) throw new ResourceNotFoundError('Download not found.')
  if (download.storageId !== claims.storageId) {
    throw new UploadTokenScopeMismatchError()
  }
  const uploadsRepo = requireDownloadUploadsRepo(deps)
  const upload = await uploadsRepo.get(downloadId, uploadId)
  if (!upload) throw new ResourceNotFoundError('Upload session not found.')
  if (upload.storageId !== claims.storageId) {
    throw new UploadTokenScopeMismatchError()
  }
  return { download, upload }
}

async function presignPartBatch(
  gateway: NonNullable<Deps['storageGateways']>[StorageKind],
  config: Parameters<typeof gateway.presignUploadPart>[0],
  upload: DownloadUploadRecord,
  partNumbers: number[],
): Promise<DownloadUploadPartGrant[]> {
  if (gateway.presignUploadParts) {
    return gateway.presignUploadParts(config, {
      objectKey: upload.objectKey,
      providerUploadId: upload.providerUploadId,
      partNumbers,
      partSizeBytes: upload.partSizeBytes,
      totalBytes: upload.totalBytes,
      expiresInSeconds: DEFAULT_GRANT_TTL_SECONDS,
    })
  }
  return Promise.all(
    partNumbers.map((partNumber) =>
      gateway.presignUploadPart(config, {
        objectKey: upload.objectKey,
        providerUploadId: upload.providerUploadId,
        partNumber,
        partSizeBytes: upload.partSizeBytes,
        totalBytes: upload.totalBytes,
        expiresInSeconds: DEFAULT_GRANT_TTL_SECONDS,
      }),
    ),
  )
}

function normalizePartSize(requested: number | undefined, totalBytes: number): number {
  if (requested === undefined) return Math.min(DEFAULT_PART_SIZE_BYTES, Math.max(1, totalBytes))
  return Math.max(1, Math.min(MAX_PART_SIZE_BYTES, Math.trunc(requested)))
}

function sanitizeFileName(fileName: string): string {
  const base = fileName
    .trim()
    .replaceAll('\\', '/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .pop()
  return base || 'download.bin'
}

function buildObjectKey(prefix: string | null, downloadId: string, fileName: string): string {
  return [prefix?.replace(/^\/+|\/+$/gu, ''), downloadId, fileName].filter(Boolean).join('/')
}

function range(start: number, end: number): number[] {
  const result: number[] = []
  for (let i = start; i <= end; i += 1) result.push(i)
  return result
}

function requireDownloadUploadsRepo(deps: Deps) {
  if (!deps.downloadUploadsRepo) throw new ResourceUnavailableError('Download uploads repository is not configured.')
  return deps.downloadUploadsRepo
}

function requireStorageGateway(deps: Deps, kind: StorageKind) {
  const gateway = deps.storageGateways?.[kind]
  if (!gateway) throw new ResourceUnavailableError('Storage gateway is not configured.')
  return gateway
}

function archivedFile(download: DownloadRecord, upload: DownloadUploadRecord): ArchivedFile {
  return {
    downloadId: download.id,
    mediaKey: download.resourceKey,
    releaseTitle: download.spec.title ?? null,
    infoHash: download.infoHash,
    storageId: upload.storageId,
    objectKey: upload.objectKey,
    fileName: upload.fileName,
    contentType: upload.contentType,
    sizeBytes: upload.totalBytes,
    fileIdx: upload.fileIdx,
  }
}

function toSession(record: DownloadUploadRecord, parts?: DownloadUploadPartGrant[]): DownloadUploadSession {
  return {
    id: record.id,
    downloadId: record.downloadId,
    storageId: record.storageId,
    objectKey: record.objectKey,
    fileName: record.fileName,
    contentType: record.contentType,
    fileIdx: record.fileIdx,
    totalBytes: record.totalBytes,
    partSizeBytes: record.partSizeBytes,
    partCount: record.partCount,
    status: record.status,
    resultEtag: record.resultEtag,
    expiresAt: record.expiresAt,
    completedAt: record.completedAt,
    canceledAt: record.canceledAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(parts ? { parts } : {}),
  }
}
