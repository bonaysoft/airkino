import type { Env } from '@server/env'
import { ResourceConflictError } from '@server/kernel/errors'
import { describe, expect, it, vi } from 'vitest'
import type { DownloadRecord } from '../domain/download'
import type { DownloaderRecord } from '../ports'
import type { Deps } from './deps'
import { issueTorrentResourceRef } from './download-resource-ref'
import { NoDownloaderOnlineError, pickAutomaticDownloader, rerouteQueuedDownloads } from './download-routing'
import { createDownload } from './downloads'

vi.mock('./agent-dispatch', () => ({
  startDownloadTask: vi.fn(async (_deps: Deps, _env: Env, record: DownloadRecord) => record),
  dispatchToHub: vi.fn(),
  resumeHostedDownload: vi.fn(),
  withdrawHostedDownload: vi.fn(),
}))

vi.mock('./download-routing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./download-routing')>()
  return { ...actual, pickAutomaticDownloader: vi.fn(), rerouteQueuedDownloads: vi.fn(async () => []) }
})

const SECRET = '0123456789abcdef0123456789abcdef'

function node(id: string): DownloaderRecord {
  return {
    id,
    description: id,
    kind: 'agent',
    config: { endpoint: '', credentials: {}, options: {} },
  } as unknown as DownloaderRecord
}

function deps() {
  const created: DownloadRecord[] = []
  const downloader = node('downloader-1')
  return {
    created,
    deps: {
      downloadsRepo: {
        findByIdempotency: async () => null,
        create: async (record: DownloadRecord) => {
          created.push(record)
          return true
        },
        get: async () => created.at(-1) ?? null,
        update: async () => created.at(-1) ?? null,
      },
      downloadersRepo: { get: async () => downloader, getEnabled: async () => downloader },
      storagesRepo: { getEnabled: async () => ({ id: 'storage-2' }), getDefault: async () => ({ id: 'storage-1' }) },
      indexersRepo: { listEnabled: async () => [] },
      downloaderGateways: { agent: { supportedSourceTypes: ['magnet', 'torrent_url', 'http'] } },
      downloaderHub: { assignTask: async () => ({ delivered: true, queued: false }) },
    } as unknown as Deps,
  }
}

function env(order: string[] = []): Env {
  return {
    PUBLIC_APP_ORIGIN: 'https://app.test',
    downloadResourceRefSecret: SECRET,
    settings: { downloaderOrder: order },
  } as unknown as Env
}

async function resourceRef() {
  return (await issueTorrentResourceRef(SECRET, 'user-1', 'tmdb:movie:550', torrent())).resourceRef
}

function torrent() {
  return {
    id: 'release-1',
    downloadTarget: null,
    title: 'Fight Club 1999',
    fileName: 'fight-club.mkv',
    indexer: 'mock',
    size: 12,
    seeders: 1,
    leechers: 1,
    files: 1,
    protocol: 'torrent' as const,
    publishDate: '2026-11-30T00:00:00.000Z',
    downloadUrl: null,
    magnetUrl: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567',
    infoUrl: null,
    infoHash: '0123456789abcdef0123456789abcdef01234567',
    categories: ['Movies/HD'],
    categoryIds: [2040],
    indexerFlags: [],
    imdbId: null,
    tmdbId: 550,
    tvdbId: null,
  }
}

describe('a download started for a storage', () => {
  it('runs on the node the instance picks, in the administrator’s order', async () => {
    vi.mocked(pickAutomaticDownloader).mockResolvedValue(node('downloader-2'))
    const t = deps()

    const created = await createDownload(t.deps, env(['downloader-2']), { userId: 'user-1', isAdmin: false }, 'auto', {
      resourceRef: await resourceRef(),
      storageId: 'storage-2',
    })

    expect(pickAutomaticDownloader).toHaveBeenCalledWith(t.deps, ['downloader-2'])
    expect(created).toMatchObject({
      downloaderId: 'downloader-2',
      storageId: 'storage-2',
      isAutoRouted: true,
    })
    expect(rerouteQueuedDownloads).not.toHaveBeenCalled()
  })

  it('runs on the node named instead, and is not routed again', async () => {
    vi.mocked(pickAutomaticDownloader).mockClear()
    const t = deps()

    const created = await createDownload(t.deps, env(), { userId: 'user-1', isAdmin: false }, 'named', {
      resourceRef: await resourceRef(),
      downloaderId: 'downloader-1',
      storageId: 'storage-2',
    })

    expect(pickAutomaticDownloader).not.toHaveBeenCalled()
    expect(created).toMatchObject({ downloaderId: 'downloader-1', storageId: 'storage-2', isAutoRouted: false })
  })

  it('moves to a free node when the node it picks makes it wait', async () => {
    vi.mocked(pickAutomaticDownloader).mockResolvedValue(node('hosted-1'))
    const { startDownloadTask } = await import('./agent-dispatch')
    vi.mocked(startDownloadTask).mockImplementationOnce(async (_deps, _env, record: DownloadRecord) => ({
      ...record,
      status: 'queued',
    }))
    vi.mocked(rerouteQueuedDownloads).mockResolvedValueOnce([{ id: 'moved' } as DownloadRecord])
    const t = deps()

    const created = await createDownload(t.deps, env(), { userId: 'user-1', isAdmin: false }, 'queued', {
      resourceRef: await resourceRef(),
      storageId: 'storage-2',
    })

    expect(rerouteQueuedDownloads).toHaveBeenCalledWith(t.deps, env(), t.created[0]?.id)
    expect(created.id).toBe('moved')
  })

  it('is refused while no node is online', async () => {
    vi.mocked(pickAutomaticDownloader).mockRejectedValue(new NoDownloaderOnlineError())
    const t = deps()

    await expect(
      createDownload(t.deps, env(), { userId: 'user-1', isAdmin: false }, 'offline', {
        resourceRef: await resourceRef(),
        storageId: 'storage-2',
      }),
    ).rejects.toThrow(new ResourceConflictError('No download node is online to take this download.'))
    expect(t.created).toEqual([])
  })

  it('surfaces another failure of the node choice as it is', async () => {
    const cause = new Error('The download nodes could not be read.')
    vi.mocked(pickAutomaticDownloader).mockRejectedValue(cause)
    const t = deps()

    await expect(
      createDownload(t.deps, env(), { userId: 'user-1', isAdmin: false }, 'broken', {
        resourceRef: await resourceRef(),
        storageId: 'storage-2',
      }),
    ).rejects.toBe(cause)
  })
})
