import { encryptConnectorPayload } from '@server/domain/connector-credentials'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import type {
  MediaServerCatalog,
  StorageGateway,
  StorageRecord,
  StorageScanRecord,
  StorageScansRepo,
  StoredFilePage,
} from './ports'
import { ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'
import {
  createStorageScan,
  getStorageScan,
  listStorageScans,
  processStorageScan,
  recoverStorageScans,
} from './storage-scans'

const SECRET = '0123456789abcdef0123456789abcdef'

async function storageRecord(): Promise<StorageRecord> {
  return {
    id: 'storage-1',
    name: 'Media',
    kind: 's3',
    endpoint: 'https://s3.example.test',
    bucket: 'media',
    region: 'auto',
    prefix: null,
    credentialsEncrypted: await encryptConnectorPayload(SECRET, { accessKeyId: 'AKIA', secretAccessKey: 'SECRET' }),
    options: { forcePathStyle: true },
    isDefault: true,
    isEnabled: true,
    healthStatus: 'online',
    healthMessage: null,
    healthCheckedAt: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  }
}

function fakeScans() {
  const rows = new Map<string, StorageScanRecord>()
  const repo: StorageScansRepo = {
    async create(record) {
      rows.set(record.id, record)
    },
    async get(id) {
      return rows.get(id) ?? null
    },
    async list() {
      return { items: [...rows.values()], total: rows.size }
    },
    async update(id, expectedUpdatedAt, patch) {
      const row = rows.get(id)
      if (!row || row.updatedAt !== expectedUpdatedAt) return null
      const next = { ...row, ...patch }
      rows.set(id, next)
      return next
    },
    async listStalled(before) {
      return [...rows.values()].filter((row) => row.status !== 'completed' && row.updatedAt < before)
    },
  }
  return { repo, rows }
}

async function depsWith(
  pages: Array<StoredFilePage | Error>,
  addScannedFile: MediaServerCatalog['addScannedFile'] = vi.fn(async () => 'added' as const),
) {
  const storage = await storageRecord()
  const scans = fakeScans()
  const enqueue = vi.fn(async () => {})
  const listFiles = vi.fn<StorageGateway['listFiles']>(async () => {
    const page = pages.shift()
    if (!page || page instanceof Error) throw page ?? new Error('no page')
    return page
  })
  const deps = {
    storagesRepo: { getEnabled: async (id: string) => (id === storage.id ? storage : null) },
    storageGateways: { s3: { listFiles } },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
    mediaServerCatalog: { addScannedFile },
    storageScansRepo: scans.repo,
    storageScanQueue: { enqueue },
  } as unknown as Deps
  return { deps, scans, enqueue, listFiles, addScannedFile }
}

const file = (key: string) => ({ key, name: key.split('/').pop() as string, sizeBytes: 10 })

describe('storage scans', () => {
  it('queues a scan of an enabled storage, with the folder path trimmed', async () => {
    const { deps, enqueue } = await depsWith([])
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: ' /Movies/ ', collectionType: 'movies', requestedByUserId: 'admin' },
      5,
    )
    expect(scan).toMatchObject({ path: 'Movies', status: 'queued', cursor: null, addedCount: 0, createdAt: 5 })
    expect(enqueue).toHaveBeenCalledWith({ scanId: scan.id })
    expect(await getStorageScan(deps, scan.id)).toEqual(scan)
    expect((await listStorageScans(deps, { page: 1, pageSize: 20 })).total).toBe(1)
    await expect(
      createStorageScan(deps, { storageId: 'missing', path: '', collectionType: 'movies', requestedByUserId: 'admin' }),
    ).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(
      createStorageScan({ ...deps, storagesRepo: undefined } as Deps, {
        storageId: 'storage-1',
        path: '',
        collectionType: 'movies',
        requestedByUserId: 'admin',
      }),
    ).rejects.toBeInstanceOf(ResourceUnavailableError)
  })

  it('adds the files of each page, counting outcomes, until the listing ends', async () => {
    const addScannedFile = vi.fn(async (_source: unknown, _type: unknown, input: { key: string }) => {
      if (input.key.endsWith('.nfo')) return 'ignored' as const
      if (input.key.includes('Old')) return 'updated' as const
      if (input.key.includes('Bad')) throw new Error('no match')
      return 'added' as const
    })
    const { deps, scans } = await depsWith(
      [
        { files: [file('Movies/A.mkv'), file('Movies/a.nfo')], cursor: 'page-2' },
        { files: [file('Movies/Old.mkv'), file('Movies/Bad.mkv')], cursor: null },
      ],
      addScannedFile,
    )
    let clock = 10
    const now = () => clock++
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: 'Movies', collectionType: 'tvshows', requestedByUserId: 'admin' },
      1,
    )

    expect(await processStorageScan(deps, SECRET, scan.id, now)).toBe(true)
    expect(scans.rows.get(scan.id)).toMatchObject({ status: 'running', cursor: 'page-2', addedCount: 1 })
    expect(await processStorageScan(deps, SECRET, scan.id, now)).toBe(false)
    expect(scans.rows.get(scan.id)).toMatchObject({
      status: 'completed',
      cursor: null,
      addedCount: 1,
      updatedCount: 1,
      failedCount: 1,
      lastError: 'Movies/Bad.mkv: no match',
    })
    expect(scans.rows.get(scan.id)?.finishedAt).not.toBeNull()
    expect(addScannedFile).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://tmdb-proxy.example.test/3' }),
      'tvshows',
      {
        storageId: 'storage-1',
        key: 'Movies/A.mkv',
        path: 'Movies/A.mkv',
        name: 'A.mkv',
        sizeBytes: 10,
      },
    )
    expect(await processStorageScan(deps, SECRET, scan.id, now)).toBe(false)
  })

  it('fails the scan when the listing fails, and ignores an unknown scan', async () => {
    const { deps, scans } = await depsWith([new Error('403 from storage')])
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: '',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    expect(await processStorageScan(deps, SECRET, scan.id)).toBe(false)
    expect(scans.rows.get(scan.id)).toMatchObject({ status: 'failed', lastError: '403 from storage' })
    expect(await processStorageScan(deps, SECRET, 'missing')).toBe(false)
  })

  it('leaves a scan another delivery already took', async () => {
    const { deps, scans, listFiles } = await depsWith([{ files: [], cursor: null }])
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: '',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    const stale = { ...scan }
    scans.rows.set(scan.id, { ...scan, updatedAt: scan.updatedAt + 1 })
    deps.storageScansRepo.get = async () => stale
    expect(await processStorageScan(deps, SECRET, scan.id)).toBe(false)
    expect(listFiles).not.toHaveBeenCalled()
  })

  it('queues again the scans that stalled', async () => {
    const { deps, enqueue } = await depsWith([])
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: '', collectionType: 'movies', requestedByUserId: 'admin' },
      0,
    )
    enqueue.mockClear()
    expect(await recoverStorageScans(deps, 60 * 60 * 1000)).toBe(1)
    expect(enqueue).toHaveBeenCalledWith({ scanId: scan.id })
  })
})
