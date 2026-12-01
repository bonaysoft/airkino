import { encryptConnectorPayload } from '@server/domain/connector-credentials'
import { UploadTokenScopeMismatchError } from '@server/security/download-upload-token'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  cancelDownloadUpload,
  completeDownloadUpload,
  createDownloadUpload,
  createDownloadUploadPartGrants,
  getDownloadUpload,
} from './download-uploads'
import type { DownloadRecord, DownloadUploadRecord, StorageRecord } from './ports'
import { IdempotencyConflictError, ResourceConflictError } from './resource-errors'

const SECRET = '0123456789abcdef0123456789abcdef'

async function createUploadDeps() {
  const streamBuffer = { deleteDownload: vi.fn(async (_downloadId: string) => undefined) }
  const credentialsEncrypted = await encryptConnectorPayload(SECRET, {
    accessKeyId: 'AKIA_TEST',
    secretAccessKey: 'SECRET_TEST',
  })
  const storage: StorageRecord = {
    id: 'storage-1',
    name: 'Test S3',
    kind: 's3',
    endpoint: 'https://s3.example.test',
    bucket: 'media',
    region: 'auto',
    prefix: 'airkino',
    credentialsEncrypted,
    options: { forcePathStyle: true },
    isDefault: true,
    isEnabled: true,
    healthStatus: 'online',
    healthMessage: 'ok',
    healthCheckedAt: Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    deletedAt: null,
  }

  let download: DownloadRecord = {
    id: 'download-1',
    userId: 'user-1',
    idempotencyKey: 'dl-idem-1',
    requestHash: 'hash',
    resourceRef: 'torrent-ref:v1:abc',
    resourceKind: 'release',
    resourceKey: 'tmdb:movie:1',
    downloaderId: 'downloader-1',
    storageId: 'storage-1',
    infoHash: null,
    spec: { sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:abc', title: 'Movie' },
    status: 'running',
    stage: 'downloading',
    externalTaskId: null,
    downstreamStatus: null,
    downstreamRevision: null,
    downloadedBytes: 100,
    storageUploadedBytes: 0,
    totalBytes: 100,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: null,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    completedAt: null,
  }

  const uploads = new Map<string, DownloadUploadRecord>()
  const storageGateway = {
    probe: vi.fn(async () => undefined),
    createMultipartUpload: vi.fn(async () => ({ providerUploadId: 'provider-up-1' })),
    presignUploadPart: vi.fn(async (_config, input: { partNumber: number }) => ({
      partNumber: input.partNumber,
      url: `https://s3.example.test/media/part/${input.partNumber}`,
      method: 'PUT' as const,
      expiresAt: Date.now() + 600_000,
    })),
    completeMultipartUpload: vi.fn(async () => ({ etag: '"final-etag"' })),
    abortMultipartUpload: vi.fn(async () => undefined),
  }

  const completedRequestDownloads: string[] = []
  const deps = {
    requestsRepo: {
      async completeForDownload(downloadId: string) {
        completedRequestDownloads.push(downloadId)
      },
    },
    downloadsRepo: {
      async get(userId: string, id: string) {
        return userId === download.userId && id === download.id ? download : null
      },
      async update(userId: string, id: string, expectedUpdatedAt: string, patch: Partial<DownloadRecord>) {
        if (userId !== download.userId || id !== download.id || expectedUpdatedAt !== download.updatedAt) return null
        download = { ...download, ...patch, updatedAt: new Date(Date.parse(expectedUpdatedAt) + 1).toISOString() }
        return download
      },
    },
    storagesRepo: {
      async getEnabled(id: string) {
        return id === storage.id ? storage : null
      },
    },
    downloadUploadsRepo: {
      async create(record: DownloadUploadRecord) {
        if (record.idempotencyKey) {
          for (const existing of uploads.values()) {
            if (existing.downloadId === record.downloadId && existing.idempotencyKey === record.idempotencyKey) {
              return false
            }
          }
        }
        uploads.set(record.id, record)
        return true
      },
      async get(downloadId: string, uploadId: string) {
        const record = uploads.get(uploadId)
        return record && record.downloadId === downloadId ? record : null
      },
      async findByIdempotency(downloadId: string, key: string) {
        return [...uploads.values()].find((r) => r.downloadId === downloadId && r.idempotencyKey === key) ?? null
      },
      async listByDownload(downloadId: string) {
        return [...uploads.values()].filter((r) => r.downloadId === downloadId)
      },
      async complete(
        downloadId: string,
        uploadId: string,
        expectedUpdatedAt: number,
        input: { parts: Array<{ partNumber: number; etag: string }>; resultEtag: string | null; completedAt: number },
      ) {
        const current = uploads.get(uploadId)
        if (!current || current.downloadId !== downloadId || current.updatedAt !== expectedUpdatedAt) return null
        const updated: DownloadUploadRecord = {
          ...current,
          status: 'completed',
          completedParts: input.parts,
          resultEtag: input.resultEtag,
          completedAt: input.completedAt,
          updatedAt: expectedUpdatedAt + 1,
        }
        uploads.set(uploadId, updated)
        return updated
      },
      async cancel(downloadId: string, uploadId: string, expectedUpdatedAt: number, canceledAt: number) {
        const current = uploads.get(uploadId)
        if (!current || current.downloadId !== downloadId || current.updatedAt !== expectedUpdatedAt) return null
        const updated: DownloadUploadRecord = {
          ...current,
          status: 'canceled',
          canceledAt,
          updatedAt: expectedUpdatedAt + 1,
        }
        uploads.set(uploadId, updated)
        return updated
      },
    },
    storageGateways: { s3: storageGateway },
    streamBuffer,
  } as unknown as Deps

  return { deps, storageGateway, streamBuffer, getDownload: () => download, completedRequestDownloads }
}

describe('download upload usecases', () => {
  const claims = {
    downloadId: 'download-1',
    storageId: 'storage-1',
    downloaderId: 'downloader-1',
    userId: 'user-1',
    exp: Date.now() + 60_000,
  }

  it('enforces upload token scope and completes multipart upload lifecycle', async () => {
    const { deps, getDownload, completedRequestDownloads } = await createUploadDeps()

    await expect(
      createDownloadUpload(deps, SECRET, { ...claims, downloadId: 'other-dl' }, undefined, {
        downloadId: 'download-1',
        fileName: 'movie.mkv',
        totalBytes: 100,
      }),
    ).rejects.toBeInstanceOf(UploadTokenScopeMismatchError)

    const created = await createDownloadUpload(deps, SECRET, claims, 'idem-1', {
      downloadId: 'download-1',
      fileName: 'movie.mkv',
      totalBytes: 100,
      partSizeBytes: 50,
    })
    expect(created.replayed).toBe(false)
    expect(created.session.partCount).toBe(2)
    expect(created.session.parts).toHaveLength(2)

    const replayed = await createDownloadUpload(deps, SECRET, claims, 'idem-1', {
      downloadId: 'download-1',
      fileName: 'movie.mkv',
      totalBytes: 100,
      partSizeBytes: 50,
    })
    expect(replayed.replayed).toBe(true)
    expect(replayed.session.id).toBe(created.session.id)

    await expect(
      createDownloadUpload(deps, SECRET, claims, 'idem-1', {
        downloadId: 'download-1',
        fileName: 'different.mkv',
        totalBytes: 100,
        partSizeBytes: 50,
      }),
    ).rejects.toBeInstanceOf(IdempotencyConflictError)

    const grants = await createDownloadUploadPartGrants(deps, SECRET, claims, 'download-1', created.session.id, [2])
    expect(grants.grants).toHaveLength(1)
    expect(grants.grants[0]?.partNumber).toBe(2)

    const fetched = await getDownloadUpload(deps, claims, 'download-1', created.session.id)
    expect(fetched.id).toBe(created.session.id)

    const completed = await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])
    expect(completed.created).toBe(true)
    expect(completed.session.status).toBe('completed')
    expect(getDownload().status).toBe('completed')
    expect(getDownload().resultObjectId).toBe('airkino/download-1/movie.mkv')
    expect(completedRequestDownloads).toEqual(['download-1'])

    const completedReplay = await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])
    expect(completedReplay.created).toBe(false)

    await expect(cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id)).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })

  it('cancels an open upload session idempotently', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    const created = await createDownloadUpload(deps, SECRET, claims, undefined, {
      downloadId: 'download-1',
      fileName: 'movie.mkv',
      totalBytes: 100,
      partSizeBytes: 50,
    })

    const canceled = await cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id)
    expect(canceled.created).toBe(true)
    expect(canceled.session.status).toBe('canceled')
    expect(storageGateway.abortMultipartUpload).toHaveBeenCalledOnce()

    const replay = await cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id)
    expect(replay.created).toBe(false)

    await expect(
      createDownloadUploadPartGrants(deps, SECRET, claims, 'download-1', created.session.id, [1]),
    ).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(
      completeDownloadUpload(deps, SECRET, claims, 'download-1', created.session.id, [{ partNumber: 1, etag: '"e1"' }]),
    ).rejects.toBeInstanceOf(ResourceConflictError)
  })

  it('completes upload and download immediately on provider instant upload (秒传)', async () => {
    const { deps, storageGateway, streamBuffer, getDownload, completedRequestDownloads } = await createUploadDeps()
    storageGateway.createMultipartUpload.mockResolvedValueOnce({
      providerUploadId: '{"objectId":"obj_1","sessionId":null,"instant":true}',
      partCount: 1,
      instant: true,
      resultEtag: '"instant-etag"',
    } as never)

    const { session } = await createDownloadUpload(deps, SECRET, claims, 'idem-instant', {
      downloadId: 'download-1',
      fileName: 'dup.mkv',
      totalBytes: 128,
    })
    expect(session.status).toBe('completed')
    expect(session.resultEtag).toBe('"instant-etag"')
    expect(session.parts).toEqual([])
    expect(getDownload().status).toBe('completed')
    expect(completedRequestDownloads).toEqual(['download-1'])
    // [spec: downloads/stream-buffer-cleanup] an archived download's buffered pieces go at once.
    expect(streamBuffer.deleteDownload).toHaveBeenCalledWith('download-1')
  })
})
