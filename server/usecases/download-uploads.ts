import { type ArchiveSubject, type DownloadedFile, planArchive } from '@server/domain/archive-layout'
import type { ArchivedFile } from '@server/domain/media-file'
import { generateUuidV7 } from '@server/domain/uuidv7'
import {
  IdempotencyConflictError,
  NoArchivableFilesError,
  ResourceConflictError,
  ResourceNotFoundError,
  ResourceUnavailableError,
} from '@server/kernel/errors'
import { hashSecret } from '@server/modules/identity'
import { type DownloadUploadTokenClaims, UploadTokenScopeMismatchError } from '@server/security/download-upload-token'
import { getAirkinoDownloadResourceDirectory, parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import { parseTmdbMediaKey } from '@shared/media-key'
import type { DownloadUploadPartGrant, DownloadUploadSession, StorageKind } from '@shared/types'
import { bookArchiveFolder, downloadBookFormat, isBookKey } from './book-files'
import type { Deps } from './deps'
import { releaseDownloadStream } from './download-streams'
import { getMediaDetails } from './media'
import { indexCompletedUpload } from './media-files'
import { albumArchiveFolder, isAlbumKey, musicTrackAlbumKey } from './music-files'
import {
  type DownloadRecord,
  type DownloadUploadPartRecord,
  type DownloadUploadRecord,
  StaleWriteError,
  type StorageGateway,
} from './ports'
import { scheduleUpgradeSearch } from './request-fulfilment'
import { settleRequestForDownload } from './requests'
import { resolveStorageConfig } from './storages'

const DEFAULT_PART_SIZE_BYTES = 8 * 1024 * 1024
const MAX_PART_SIZE_BYTES = 100 * 1024 * 1024
const MAX_INITIAL_GRANTS = 10
const DEFAULT_GRANT_TTL_SECONDS = 900
const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000

export interface DownloadManifestInput {
  downloadId: string
  /** Every file the agent downloaded; the server decides which are archived and where. */
  files: DownloadedFile[]
  partSizeBytes?: number
}

/** An archived file of the manifest: the agent's file and the upload session the server opened for it. */
export interface DownloadManifestEntry {
  sourcePath: string
  upload: DownloadUploadSession
}

export function downloadUploadEtag(record: Pick<DownloadUploadRecord, 'id' | 'updatedAt'>): string {
  return `"download-upload-${record.id}-${record.updatedAt}"`
}

/**
 * Takes the files a download's agent fetched, plans where each media file goes in the
 * storage and opens an upload session for each. Submitting the same manifest again
 * returns the sessions already open, so an agent that restarts resumes them.
 */
export async function submitDownloadManifest(
  deps: Deps,
  credentialsSecret: string,
  claims: DownloadUploadTokenClaims,
  input: DownloadManifestInput,
): Promise<DownloadManifestEntry[]> {
  if (claims.downloadId !== input.downloadId) throw new UploadTokenScopeMismatchError()
  const uploadsRepo = requireDownloadUploadsRepo(deps)
  const download = await deps.downloadsRepo.get(claims.userId, input.downloadId)
  if (!download) throw new ResourceNotFoundError('Download not found.')
  if (download.storageId !== claims.storageId) throw new UploadTokenScopeMismatchError()
  if (download.status === 'completed' || download.status === 'canceled' || download.status === 'failed') {
    throw new ResourceConflictError('Upload sessions cannot be created for terminal downloads.')
  }

  const placements = planArchive(input.files, await archiveSubject(deps, download))
  if (placements.length === 0) throw new NoArchivableFilesError()

  const { record: storage, config } = await resolveStorageConfig(deps, credentialsSecret, claims.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  const prefix = config.prefix?.replace(/^\/+|\/+$/gu, '')
  const entries: DownloadManifestEntry[] = []
  let opened = 0
  for (const placement of placements) {
    const partSizeBytes = normalizePartSize(input.partSizeBytes, placement.sizeBytes)
    const idempotencyKey = `manifest:${await hashSecret(placement.sourcePath)}`
    const requestHash = await hashSecret(
      JSON.stringify({ sizeBytes: placement.sizeBytes, fileIdx: placement.fileIdx, fileCount: placements.length }),
    )
    const existing = await uploadsRepo.findByIdempotency(download.id, idempotencyKey)
    if (existing) {
      if (existing.requestHash !== requestHash) throw new IdempotencyConflictError()
      entries.push({ sourcePath: placement.sourcePath, upload: await resumeSession(gateway, config, existing) })
      continue
    }

    const objectKey = [prefix, placement.path].filter(Boolean).join('/')
    const created = await gateway.createMultipartUpload(config, {
      objectKey,
      fileName: placement.fileName,
      totalBytes: placement.sizeBytes,
      partSizeBytes,
      contentType: placement.contentType,
    })
    const effectivePartSize = created.partSizeBytes ?? partSizeBytes
    const now = Date.now()
    const isInstant = created.instant === true
    const record: DownloadUploadRecord = {
      id: generateUuidV7(now),
      downloadId: download.id,
      storageId: claims.storageId,
      idempotencyKey,
      requestHash,
      objectKey,
      fileName: placement.fileName,
      contentType: placement.contentType,
      fileIdx: placement.fileIdx,
      fileCount: placements.length,
      totalBytes: placement.sizeBytes,
      partSizeBytes: effectivePartSize,
      partCount: created.partCount ?? Math.max(1, Math.ceil(placement.sizeBytes / effectivePartSize)),
      providerUploadId: created.providerUploadId,
      status: isInstant ? 'completed' : 'open',
      completedParts: [],
      resultEtag: isInstant ? (created.resultEtag ?? null) : null,
      expiresAt: created.expiresAt ?? now + UPLOAD_SESSION_TTL_MS,
      completedAt: isInstant ? now : null,
      canceledAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    if (!(await uploadsRepo.create(record))) {
      const raced = await uploadsRepo.findByIdempotency(download.id, idempotencyKey)
      if (!raced || raced.requestHash !== requestHash) throw new IdempotencyConflictError()
      entries.push({ sourcePath: placement.sourcePath, upload: await resumeSession(gateway, config, raced) })
      continue
    }
    if (isInstant) {
      await indexCompletedUpload(deps, credentialsSecret, archivedFile(download, record))
      entries.push({ sourcePath: placement.sourcePath, upload: toSession(record, []) })
      continue
    }
    opened += 1
    const parts = created.initialParts
      ? created.initialParts.slice(0, MAX_INITIAL_GRANTS)
      : await presignPartBatch(gateway, config, record, range(1, Math.min(record.partCount, MAX_INITIAL_GRANTS)))
    entries.push({ sourcePath: placement.sourcePath, upload: toSession(record, parts, gateway) })
  }

  const current = (await deps.downloadsRepo.get(claims.userId, download.id)) ?? download
  if (opened > 0) {
    await deps.downloadsRepo.update(claims.userId, current.id, current.updatedAt, {
      status: 'running',
      stage: 'uploading',
      totalBytes: placements.reduce((sum, placement) => sum + placement.sizeBytes, 0),
      resultName: current.resultName ?? placements[0].fileName,
    })
  } else {
    await completeDownloadIfArchived(deps, claims.userId, current.id, storage.bucket, Date.now())
  }
  return entries
}

/** The download's media, which lays its files out; a lookup that fails falls back to the release's title. */
async function archiveSubject(deps: Deps, download: DownloadRecord): Promise<ArchiveSubject> {
  const releaseTitle = download.spec.title ?? null
  const fallbackTitle = releaseTitle || download.id
  const type = parseAirkinoDownloadResourceType(download.spec.category)
  const media = parseTmdbMediaKey(download.resourceKey)
  if (media && (type === 'movie' || type === 'tv' || type === null)) {
    const named = await getMediaDetails(deps, media.kind, media.tmdbId, 'US').then(
      (details) => ({ title: details.englishTitle || details.title, year: Number(details.releaseYear) || null }),
      () => ({ title: fallbackTitle, year: null }),
    )
    return media.kind === 'movie'
      ? { kind: 'movie', tmdbId: media.tmdbId, ...named }
      : { kind: 'series', tmdbId: media.tmdbId, releaseTitle, ...named }
  }
  if (isAlbumKey(download.resourceKey)) {
    // An album request: `Music/Artist/Album (Year)/…`, keeping the release's own disc folders.
    const folder = await albumArchiveFolder(deps, download.resourceKey)
    return { kind: 'files', folder: folder ?? `Music/${fallbackTitle}`, accept: ['audio'] }
  }
  const songAlbumKey = await musicTrackAlbumKey(deps, download)
  if (songAlbumKey) {
    // A song from a music connector: filed under the MusicBrainz album it was matched to.
    const folder = await albumArchiveFolder(deps, songAlbumKey)
    if (folder) return { kind: 'files', folder, accept: ['audio'] }
  }
  if (isBookKey(download.resourceKey)) {
    // A book request: `Ebooks/Author/Title (Year)/…` or `Audiobooks/…`, keeping only the asked-for kind.
    const format = downloadBookFormat(download.spec.category)
    const folder = await bookArchiveFolder(deps, download.resourceKey, format)
    const fallback = format === 'audiobook' ? `Audiobooks/${fallbackTitle}` : `Ebooks/${fallbackTitle}`
    return { kind: 'files', folder: folder ?? fallback, accept: [format === 'audiobook' ? 'audio' : 'book'] }
  }
  const directory = getAirkinoDownloadResourceDirectory(download.spec.category) ?? 'Downloads'
  if (type === 'music') {
    return {
      kind: 'files',
      folder: [directory, download.spec.targetSubdirectory].filter(Boolean).join('/'),
      accept: ['audio'],
    }
  }
  const folder = `${directory}/${fallbackTitle}`
  if (type === 'ebook') return { kind: 'files', folder, accept: ['book'] }
  if (type === 'audiobook') return { kind: 'files', folder, accept: ['audio'] }
  return { kind: 'files', folder, accept: ['video', 'audio', 'book'] }
}

async function resumeSession(
  gateway: StorageGateway,
  config: Parameters<StorageGateway['presignUploadPart']>[0],
  upload: DownloadUploadRecord,
): Promise<DownloadUploadSession> {
  const parts =
    upload.status === 'open'
      ? await presignPartBatch(gateway, config, upload, range(1, Math.min(upload.partCount, MAX_INITIAL_GRANTS)))
      : []
  return toSession(upload, parts, gateway)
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
  if (upload.status === 'canceled') {
    throw new ResourceConflictError('Cannot complete a canceled upload session.')
  }
  const { record: storage, config } = await resolveStorageConfig(deps, credentialsSecret, upload.storageId)
  if (upload.status === 'completed') {
    // A retry after the download could not be completed completes it now.
    await completeDownloadIfArchived(deps, claims.userId, download.id, storage.bucket, upload.completedAt ?? Date.now())
    return { session: toSession(upload), created: false }
  }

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

  await completeDownloadIfArchived(deps, claims.userId, download.id, storage.bucket, now)
  await indexCompletedUpload(deps, credentialsSecret, archivedFile(download, updatedUpload))

  return { session: toSession(updatedUpload), created: true }
}

/** A download that ended is not completed by a late upload. */
const ENDED_STATUSES: ReadonlyArray<DownloadRecord['status']> = ['completed', 'canceled', 'failed']

/** How often completing a download is tried again after the node's progress reports moved it on. */
const COMPLETE_ATTEMPTS = 5

/**
 * Completes the download once every file it archives is uploaded: as many
 * uploads as the largest fileCount its uploads declared (one when none did).
 * The download's result is its first archived file; its sizes cover them all.
 * The node keeps reporting progress while the storage finishes a file, so the
 * download is read again for each attempt: a lost completion would leave it
 * running forever, with its player waiting on a node that let the torrent go.
 */
async function completeDownloadIfArchived(
  deps: Deps,
  userId: string,
  downloadId: string,
  bucket: string,
  now: number,
): Promise<void> {
  const uploads = await requireDownloadUploadsRepo(deps).listByDownload(downloadId)
  const live = uploads.filter((upload) => upload.status !== 'canceled')
  const archived = live
    .filter((upload) => upload.status === 'completed')
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  const expected = Math.max(1, ...live.map((upload) => upload.fileCount ?? 1))
  const [primary] = archived
  if (!primary || archived.length < expected) return

  const archivedBytes = archived.reduce((sum, upload) => sum + upload.totalBytes, 0)
  for (let attempt = 0; attempt < COMPLETE_ATTEMPTS; attempt++) {
    const download = await deps.downloadsRepo.get(userId, downloadId)
    if (!download || ENDED_STATUSES.includes(download.status)) return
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
    if (!completed) continue
    await releaseDownloadStream(deps, completed)
    await settleRequestForDownload(deps, completed)
    await scheduleUpgradeSearch(deps, completed.id)
    return
  }
  throw new StaleWriteError()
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
    category: download.spec.category ?? null,
  }
}

function toSession(
  record: DownloadUploadRecord,
  parts?: DownloadUploadPartGrant[],
  gateway?: Pick<StorageGateway, 'uploadMode'>,
): DownloadUploadSession {
  const resumable = gateway?.uploadMode === 'content_range' && record.status === 'open'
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
    ...(resumable ? { uploadMode: 'content_range' as const, uploadUrl: record.providerUploadId } : {}),
  }
}
