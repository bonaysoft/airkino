import { describe, expect, it, vi } from 'vitest'
import type { IndexerSearchItem } from '../../shared/types'
import type { Env } from '../env'
import { issueTorrentResourceRef } from '../security/download-resource-ref'
import type { Deps } from './deps'
import {
  cancelDownload,
  createDownload,
  deleteDownload,
  processDownloadReconciliation,
  recoverDownloadReconciliations,
  suspendDownload,
} from './downloads'
import { type DownloadRecord, DownloadSubmissionRejectedError, DownloadSubmissionUnknownError } from './ports'
import { DownloadManagementUnsupportedError, DownloadNotTerminalError } from './resource-errors'

describe('unified download management', () => {
  it('marks an explicit downstream rejection failed without retrying it as uncertain', async () => {
    const secret = 'download-test-resource-reference-secret'
    const issued = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    const f = submissionFixture(true)
    f.deps.downloaderHub = {
      assignTask: async () => {
        throw new DownloadSubmissionRejectedError('Rejected')
      },
    } as never as Deps['downloaderHub']
    await expect(
      createDownload(f.deps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'rejected', {
        downloaderId: 'downloader-1',
        resourceRef: issued.resourceRef,
      }),
    ).rejects.toThrow('rejected the download submission')
    expect(await f.deps.downloadsRepo.get('user-1', 'download-1')).toMatchObject({
      status: 'failed',
      completedAt: expect.any(String),
    })
  })

  it('recovers interrupted submissions through reconciliation and respects concurrent recovery leases', async () => {
    const secret = 'download-test-resource-reference-secret'
    const issued = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    const f = submissionFixture(true)
    const first = await createDownload(f.deps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'recover', {
      downloaderId: 'downloader-1',
      resourceRef: issued.resourceRef,
    })
    f.deps.dispatchLanesRepo.acquire = async () => ({
      acquired: false,
      lane: { key: 'test', leaseOwner: null, leaseExpiresAt: null, nextAllowedAt: null, updatedAt: 'now' },
    })
    const message = { type: 'download_reconciliation' as const, userId: 'user-1', downloadId: first.id }
    expect(await processDownloadReconciliation(f.deps, message)).toBeNull()
    expect(f.keys).toHaveLength(1)
    f.deps.dispatchLanesRepo.acquire = async () => ({
      acquired: true,
      lane: { key: 'test', leaseOwner: null, leaseExpiresAt: null, nextAllowedAt: null, updatedAt: 'now' },
    })
    f.deps.downloaderGateways.airkino_agent.submit = async () => {
      throw new Error('Still uncertain')
    }
    expect(await processDownloadReconciliation(f.deps, message)).toBeNull()
    expect(await f.deps.downloadsRepo.get('user-1', first.id)).toMatchObject({ status: 'submissionUnknown' })
    f.deps.downloaderGateways.airkino_agent.submit = async () => {
      throw new DownloadSubmissionRejectedError('Rejected by remote')
    }
    expect(await processDownloadReconciliation(f.deps, message)).toBeNull()
    expect(await f.deps.downloadsRepo.get('user-1', first.id)).toMatchObject({ status: 'failed' })
  })

  it('queues persisted recovery candidates and deletes a terminal download record', async () => {
    const current = { ...download(), status: 'completed' as const }
    const removeRecord = vi.fn(async () => true)
    const enqueue = vi.fn(async () => undefined)
    const deps = managedDeps(current)
    deps.downloadsRepo.delete = removeRecord
    deps.downloadsRepo.listReconciliationCandidates = async () => [current]
    deps.downloadReconciliationQueue = { enqueue }
    await recoverDownloadReconciliations(deps)
    expect(enqueue).toHaveBeenCalledWith({ userId: current.userId, downloadId: current.id })
    await deleteDownload(deps, current.userId, current.id)
    expect(removeRecord).toHaveBeenCalledWith(current.userId, current.id, current.updatedAt)
  })

  it('recovers an uncertain submission using the original downstream idempotency key', async () => {
    const secret = 'download-recovery-test-secret'
    const issued = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    const f = submissionFixture(true)
    const input = { downloaderId: 'downloader-1', resourceRef: issued.resourceRef }
    const first = await createDownload(
      f.deps,
      testEnv(secret),
      { userId: 'user-1', isAdmin: false },
      'same-request',
      input,
    )
    expect(first.status).toBe('submissionUnknown')
    const recovered = await createDownload(
      f.deps,
      testEnv(secret),
      { userId: 'user-1', isAdmin: false },
      'same-request',
      input,
    )
    expect(recovered).toMatchObject({ id: first.id, status: 'submitted', externalTaskId: 'remote-task-1', error: null })
    expect(f.keys).toEqual([first.id, first.id])
    expect(f.creations()).toBe(1)
  })

  it('keeps unsafe-to-retry submissions explicitly uncertain without creating another remote task', async () => {
    const secret = 'download-recovery-test-secret'
    const issued = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    const f = submissionFixture(false)
    const input = { downloaderId: 'downloader-1', resourceRef: issued.resourceRef }
    const first = await createDownload(
      f.deps,
      testEnv(secret),
      { userId: 'user-1', isAdmin: false },
      'same-request',
      input,
    )
    expect(first.status).toBe('submissionUnknown')
    expect(
      (await createDownload(f.deps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'same-request', input))
        .status,
    ).toBe('submissionUnknown')
    expect(f.keys).toEqual([first.id])
  })

  it('records a canonical release with only external ID tags', async () => {
    const secret = 'download-test-resource-reference-secret'
    const issued = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    let stored: DownloadRecord | null = null
    const deps = {
      ...agentDeps(),
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async (record: DownloadRecord) => {
          stored = record
          return true
        },
        update: async (_userId: string, _id: string, _revision: string, patch: Partial<DownloadRecord>) => {
          stored = { ...(stored as DownloadRecord), ...patch }
          return stored
        },
      },
    } as never as Deps

    const created = await createDownload(deps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'request-1', {
      downloaderId: 'downloader-1',
      resourceRef: issued.resourceRef,
    })

    expect(created.spec.tags).toEqual(['tmdbId=550', 'imdbId=137523'])
  })

  it('links a download started from an approved request to that request [spec: requests/fulfil]', async () => {
    const secret = 'download-test-resource-reference-secret'
    const issued = await issueTorrentResourceRef(secret, 'admin-1', 'tmdb:movie:550', torrent())
    const attached: Array<[string, string]> = []
    const request = { id: 'request-1', status: 'approved', mediaKey: 'tmdb:movie:550', seasonNumber: null }
    const deps = {
      ...agentDeps(),
      requestsRepo: {
        get: async (id: string) => (id === request.id ? request : null),
        attachDownload: async (id: string, downloadId: string) => {
          attached.push([id, downloadId])
          return true
        },
      },
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async () => true,
        update: async (_userId: string, _id: string, _revision: string, patch: Partial<DownloadRecord>) =>
          ({ ...patch }) as DownloadRecord,
      },
    } as never as Deps
    const input = { downloaderId: 'downloader-1', resourceRef: issued.resourceRef, requestId: request.id }

    await expect(
      createDownload(deps, testEnv(secret), { userId: 'admin-1', isAdmin: false }, 'request-download', input),
    ).rejects.toThrow('Only an administrator')
    const created = await createDownload(
      deps,
      testEnv(secret),
      { userId: 'admin-1', isAdmin: true },
      'request-download',
      input,
    )
    expect(created.status).toBe('submitted')
    expect(attached).toHaveLength(1)
    expect(attached[0]?.[0]).toBe('request-1')

    await expect(
      createDownload(deps, testEnv(secret), { userId: 'admin-1', isAdmin: true }, 'music-request', {
        downloaderId: 'downloader-1',
        resourceRef: 'music-track:musicbrainz:recording:b1392450-e666-3926-a536-22c65f834433',
        requestId: request.id,
      }),
    ).rejects.toThrow('fulfilled with a release download')
  })

  it('rejects deletion until the download is terminal', async () => {
    const current = download()
    await expect(deleteDownload(managedDeps(current), current.userId, current.id)).rejects.toBeInstanceOf(
      DownloadNotTerminalError,
    )
  })

  it('rejects suspension because the Airkino downloader does not support it', async () => {
    const current = download()
    await expect(suspendDownload(managedDeps(current), current.userId, current.id)).rejects.toBeInstanceOf(
      DownloadManagementUnsupportedError,
    )
  })
})

function agentDeps() {
  const downloader = {
    id: 'downloader-1',
    description: 'Agent',
    kind: 'airkino_agent' as const,
    config: { endpoint: '', credentials: {}, options: { targetFolder: '/media' } },
  }
  return {
    downloadersRepo: { get: async () => downloader, getEnabled: async () => downloader },
    storagesRepo: { getEnabled: async () => ({ id: 'storage-1' }), getDefault: async () => ({ id: 'storage-1' }) },
    indexersRepo: { listEnabled: async () => [] },
    downloaderGateways: { airkino_agent: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'] } },
    downloaderHub: { assignTask: async () => ({ delivered: true, queued: false }) },
  }
}

function submissionFixture(recoverable: boolean) {
  let record: DownloadRecord | null = null
  let created = 0
  const keys: string[] = []
  const deps = {
    ...agentDeps(),
    downloadsRepo: {
      findByIdempotency: async () => record,
      get: async () => record,
      create: async (value: DownloadRecord) => {
        record = value
        created += 1
        return true
      },
      update: async (_user: string, _id: string, _revision: string, patch: Partial<DownloadRecord>) => {
        record = { ...(record as DownloadRecord), ...patch }
        return record
      },
    },
    downloaderGateways: {
      airkino_agent: {
        supportedSourceTypes: ['magnet'],
        supportsIdempotentSubmission: recoverable,
        submit: async (_config: unknown, _input: unknown, key: string) => {
          keys.push(key)
          return { externalTaskId: 'remote-task-1' }
        },
      },
    },
    downloaderHub: {
      assignTask: async (_downloaderId: string, task: { downloadId: string }) => {
        keys.push(task.downloadId)
        throw new DownloadSubmissionUnknownError('Uncertain upstream transport')
      },
    },
    dispatchLanesRepo: { acquire: async () => ({ acquired: true }), release: async () => undefined },
    downloadReconciliationQueue: { enqueue: async () => undefined },
  } as unknown as Deps
  return { deps, keys, creations: () => created }
}

function managedDeps(current: DownloadRecord): Deps {
  return {
    downloadsRepo: { get: async () => current },
  } as never as Deps
}

function download(): DownloadRecord {
  return {
    id: 'download-1',
    userId: 'user-1',
    idempotencyKey: 'request-1',
    requestHash: 'hash-1',
    resourceRef: 'torrent-ref:v1:opaque',
    resourceKind: 'release',
    resourceKey: 'tmdb:movie:550',
    downloaderId: 'downloader-1',
    storageId: null,
    infoHash: null,
    spec: { sourceType: 'magnet', uri: 'magnet:?xt=urn:btih:test' },
    status: 'running',
    stage: 'downloading',
    externalTaskId: null,
    downstreamStatus: 'running',
    downstreamRevision: null,
    downloadedBytes: 10,
    storageUploadedBytes: 0,
    totalBytes: 100,
    downloadBps: 1,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: null,
    createdAt: '2026-08-05T00:00:00.000Z',
    updatedAt: '2026-08-05T00:00:00.000Z',
    completedAt: null,
  }
}

function torrent(): IndexerSearchItem {
  return {
    id: 'candidate-1',
    downloadTarget: null,
    title: 'Fight Club 1999',
    fileName: null,
    indexer: 'test',
    size: 1,
    seeders: 1,
    leechers: 0,
    files: 1,
    protocol: 'torrent',
    publishDate: null,
    downloadUrl: null,
    magnetUrl: 'magnet:?xt=urn:btih:abc',
    infoUrl: null,
    infoHash: 'abc',
    categories: [],
    categoryIds: [],
    indexerFlags: [],
    imdbId: 137523,
    tmdbId: 550,
    tvdbId: null,
  }
}

function testEnv(secret: string): Env {
  return {
    PUBLIC_APP_ORIGIN: 'https://airkino.test',
    OIDC_ISSUER: 'https://id.test',
    OIDC_CLIENT_ID: 'airkino',
    OIDC_ADMIN_SUBJECTS: 'admin',
    DOWNLOAD_RESOURCE_REF_SECRET: secret,
  } as Env
}

describe('airkino_agent download dispatch and cancellation', () => {
  it('resolves target storage, dispatches task.assign over DownloaderHub, and cancels via hub', async () => {
    const secret = '0123456789abcdef0123456789abcdef'
    const { resourceRef } = await issueTorrentResourceRef(secret, 'user-1', 'tmdb:movie:550', torrent())
    let stored: DownloadRecord | null = null
    const assignTask = vi.fn(async () => ({ delivered: true, queued: false }))
    const cancelTask = vi.fn(async () => ({ delivered: true }))

    const agentDownloader = {
      id: 'downloader-agent',
      description: 'Agent',
      kind: 'airkino_agent' as const,
      config: { endpoint: '', credentials: {}, options: {} },
      enabled: true,
      healthStatus: 'online' as const,
      healthMessage: null,
      healthCheckedAt: null,
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    }

    const deps = {
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async (record: DownloadRecord) => {
          stored = record
          return true
        },
        get: async (_userId: string, id: string) => (stored?.id === id ? stored : null),
        update: async (_userId: string, id: string, expectedUpdatedAt: string, patch: Partial<DownloadRecord>) => {
          if (!stored || stored.id !== id || stored.updatedAt !== expectedUpdatedAt) return null
          stored = { ...stored, ...patch, updatedAt: new Date(Date.parse(expectedUpdatedAt) + 1).toISOString() }
          return stored
        },
      },
      downloadersRepo: {
        get: async () => agentDownloader,
        getEnabled: async () => agentDownloader,
      },
      storagesRepo: {
        getEnabled: async (id: string) => (id === 'storage-1' ? { id: 'storage-1' } : null),
        getDefault: async () => ({ id: 'storage-default' }),
      },
      indexersRepo: { listEnabled: async () => [] },
      downloaderGateways: {
        airkino_agent: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'], supportsIdempotentSubmission: true },
      },
      downloaderHub: { assignTask, cancelTask },
    } as never as Deps

    const created = await createDownload(deps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'idem-agent-1', {
      resourceRef,
      downloaderId: agentDownloader.id,
      storageId: 'storage-1',
    })
    expect(created.status).toBe('submitted')
    expect(created.storageId).toBe('storage-1')
    expect(assignTask).toHaveBeenCalledOnce()

    const canceled = await cancelDownload(deps, 'user-1', created.id)
    expect(canceled.status).toBe('canceled')
    expect(cancelTask).toHaveBeenCalledWith(agentDownloader.id, created.id, 'Canceled by user.')

    // Missing storage throws conflict
    const noStorageDeps = {
      ...deps,
      storagesRepo: { getEnabled: async () => null, getDefault: async () => null },
    } as never as Deps
    await expect(
      createDownload(noStorageDeps, testEnv(secret), { userId: 'user-1', isAdmin: false }, 'idem-agent-2', {
        resourceRef,
        downloaderId: agentDownloader.id,
      }),
    ).rejects.toThrow('An enabled storage is required')

    // Missing downloaderHub marks submissionUnknown
    const noHubDeps = { ...deps, downloaderHub: undefined } as never as Deps
    stored = null
    const unknownHub = await createDownload(
      noHubDeps,
      testEnv(secret),
      { userId: 'user-1', isAdmin: false },
      'idem-agent-3',
      {
        resourceRef,
        downloaderId: agentDownloader.id,
      },
    )
    expect(unknownHub.status).toBe('submissionUnknown')
  })
})
