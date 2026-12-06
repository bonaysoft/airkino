import { encryptConnectorPayload } from '@server/domain/connector-credentials'
import { ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import {
  createMemoryJobQueue,
  createMemoryJobsRepo,
  createMemorySiteSettings,
  JOB_LEASE_MS,
  type JobHandlers,
  recoverJobs,
  runJob,
} from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import type {
  MediaServerCatalog,
  StorageGateway,
  StorageRecord,
  StorageScanFileRecord,
  StoredFilePage,
  UnidentifiedFilesRepo,
} from './ports'
import { createStorageScan, getStorageScan, listStorageScans, runStorageScanJob } from './storage-scans'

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
    capacityBytes: null,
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

/** Runs the scan's job as the queue consumer would; true when the scan has pages left. */
async function processStorageScan(deps: Deps, scanId: string, now: () => number = Date.now): Promise<boolean> {
  const handlers = { storage_scan: (job) => runStorageScanJob(deps, SECRET, job, now) } as JobHandlers
  await runJob(deps, scanId, handlers, now)
  return (await deps.jobsRepo.get(scanId))?.status === 'queued'
}

function fakeScanFiles() {
  const rows = new Map<string, StorageScanFileRecord>()
  const repo: Pick<UnidentifiedFilesRepo, 'record'> = {
    async record(record) {
      const existing = rows.get(record.objectKey)
      if (existing && existing.status !== 'unidentified') return false
      rows.set(record.objectKey, { ...record, id: existing?.id ?? record.id })
      return true
    },
  }
  return { repo, rows }
}

/** Reads a guess from any video name; a `.nfo` is not a video. */
const readScannedFile: MediaServerCatalog['readScannedFile'] = (_type, path) =>
  path.endsWith('.nfo')
    ? null
    : { title: path.split('/').pop() ?? '', year: null, seasonNumber: null, episodeNumber: null }

async function depsWith(
  pages: Array<StoredFilePage | Error>,
  addScannedFile: MediaServerCatalog['addScannedFile'] = vi.fn(async () => ({
    outcome: 'added' as const,
    identified: true,
  })),
) {
  const storage = await storageRecord()
  const jobsRepo = createMemoryJobsRepo()
  const jobQueue = createMemoryJobQueue()
  const scanFiles = fakeScanFiles()
  const listFiles = vi.fn<StorageGateway['listFiles']>(async () => {
    const page = pages.shift()
    if (!page || page instanceof Error) throw page ?? new Error('no page')
    return page
  })
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    storagesRepo: { getEnabled: async (id: string) => (id === storage.id ? storage : null) },
    storageGateways: { s3: { listFiles } },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
    mediaServerCatalog: { addScannedFile, readScannedFile },
    jobsRepo,
    jobQueue,
    unidentifiedFilesRepo: scanFiles.repo,
  } as unknown as Deps
  return { deps, jobsRepo, jobQueue, scanFiles, listFiles, addScannedFile }
}

const file = (key: string) => ({ key, name: key.split('/').pop() as string, sizeBytes: 10 })

describe('storage scans', () => {
  it('queues a scan of an enabled storage, with the folder path trimmed', async () => {
    const { deps, jobQueue } = await depsWith([])
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: ' /Movies/ ', collectionType: 'movies', requestedByUserId: 'admin' },
      5,
    )
    expect(scan).toMatchObject({ path: 'Movies', status: 'queued', addedCount: 0, createdAt: 5 })
    expect(jobQueue.sent).toEqual([{ jobId: scan.id }])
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
      if (input.key.endsWith('.nfo')) return { outcome: 'ignored' as const, identified: true }
      if (input.key.includes('Old')) return { outcome: 'updated' as const, identified: true }
      if (input.key.includes('Bad')) throw new Error('no match')
      return { outcome: 'added' as const, identified: true }
    })
    const { deps, jobsRepo, jobQueue } = await depsWith(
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

    expect(await processStorageScan(deps, scan.id, now)).toBe(true)
    // The scan waits in the queue for its next page, with where it has got to.
    expect(jobsRepo.rows.get(scan.id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      progress: { cursor: 'page-2', addedCount: 1 },
    })
    expect(jobQueue.sent).toEqual([{ jobId: scan.id }, { jobId: scan.id }])
    expect(await getStorageScan(deps, scan.id)).toMatchObject({ status: 'queued', addedCount: 1 })
    expect(await processStorageScan(deps, scan.id, now)).toBe(false)
    expect(jobsRepo.rows.get(scan.id)?.progress).toMatchObject({ cursor: null })
    expect(await getStorageScan(deps, scan.id)).toMatchObject({
      status: 'completed',
      addedCount: 1,
      updatedCount: 1,
      failedCount: 1,
      unidentifiedCount: 1,
      lastError: 'Movies/Bad.mkv: no match',
    })
    expect((await getStorageScan(deps, scan.id))?.finishedAt).not.toBeNull()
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
    expect(await processStorageScan(deps, scan.id, now)).toBe(false)
  })

  it('keeps each video it could not identify, and does not offer a skipped one again [spec: storages/scan-unidentified-files]', async () => {
    const addScannedFile = vi.fn(async (_source: unknown, _type: unknown, input: { key: string }) => {
      if (input.key.endsWith('.nfo')) return { outcome: 'ignored' as const, identified: true }
      if (input.key.includes('Bad')) throw new Error('TMDB down')
      return { outcome: 'added' as const, identified: !input.key.includes('Mystery') }
    })
    const page = () => ({
      files: [file('Movies/Known.mkv'), file('Movies/Mystery.mkv'), file('Movies/Bad.mkv'), file('Movies/x.nfo')],
      cursor: null,
    })
    const { deps, scanFiles } = await depsWith([page(), page()], addScannedFile)
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Movies',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    expect(await processStorageScan(deps, scan.id)).toBe(false)

    expect(await getStorageScan(deps, scan.id)).toMatchObject({ addedCount: 2, failedCount: 1, unidentifiedCount: 2 })
    expect([...scanFiles.rows.values()]).toEqual([
      expect.objectContaining({
        scanId: scan.id,
        objectKey: 'Movies/Mystery.mkv',
        path: 'Movies/Mystery.mkv',
        name: 'Mystery.mkv',
        status: 'unidentified',
        reason: 'no_match',
        error: null,
        guess: { title: 'Mystery.mkv', year: null, seasonNumber: null, episodeNumber: null },
      }),
      expect.objectContaining({ objectKey: 'Movies/Bad.mkv', reason: 'failed', error: 'TMDB down' }),
    ])

    // The administrator skips one; the next scan offers only the other again.
    const mystery = scanFiles.rows.get('Movies/Mystery.mkv') as StorageScanFileRecord
    scanFiles.rows.set(mystery.objectKey, { ...mystery, status: 'skipped' })
    const again = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Movies',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    await processStorageScan(deps, again.id)
    expect(await getStorageScan(deps, again.id)).toMatchObject({ unidentifiedCount: 1 })
    expect(scanFiles.rows.get('Movies/Mystery.mkv')?.status).toBe('skipped')
  })

  it('records what the storage reports about a video, and whether TMDB has a likely match for its name', async () => {
    const media = {
      width: 1920,
      height: 800,
      durationSeconds: 7500,
      videoCodec: 'H264',
      audioCodec: 'DTS',
      audioChannels: 6,
    }
    const { deps, scanFiles } = await depsWith(
      [
        {
          files: [
            { ...file('Movies/Zone of Interest.mkv'), media },
            file('Movies/Unknown Thing.mkv'),
            file('Movies/Down.mkv'),
          ],
          cursor: null,
        },
      ],
      vi.fn(async () => ({ outcome: 'added' as const, identified: false })),
    )
    const search = vi.fn(async (_source: unknown, title: string) => {
      if (title === 'Down.mkv') throw new Error('TMDB down')
      return [
        {
          id: title === 'Zone of Interest.mkv' ? 467244 : 1,
          kind: 'movie' as const,
          title: title === 'Zone of Interest.mkv' ? 'Zone of Interest.mkv' : 'Something else',
          originalTitle: '',
          overview: '',
          posterUrl: null,
          backdropUrl: null,
          releaseYear: '2023',
          rating: null,
          genres: [],
        },
      ]
    })
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Movies',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    await processStorageScan({ ...deps, mediaProvider: { search } } as unknown as Deps, scan.id)

    expect(scanFiles.rows.get('Movies/Zone of Interest.mkv')).toMatchObject({ guessed: true, media })
    expect(scanFiles.rows.get('Movies/Unknown Thing.mkv')).toMatchObject({ guessed: false, media: null })
    // A search that fails leaves the file without a guess rather than failing the scan.
    expect(scanFiles.rows.get('Movies/Down.mkv')).toMatchObject({ guessed: false })
  })

  it('fails the scan when the listing fails, and ignores an unknown scan', async () => {
    const { deps, jobsRepo } = await depsWith([new Error('403 from storage')])
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: '',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    expect(await processStorageScan(deps, scan.id)).toBe(false)
    expect(jobsRepo.rows.get(scan.id)).toMatchObject({ status: 'failed', error: '403 from storage' })
    expect(await getStorageScan(deps, scan.id)).toMatchObject({ status: 'failed', lastError: '403 from storage' })
    expect(await processStorageScan(deps, 'missing')).toBe(false)
    expect(await getStorageScan(deps, 'missing')).toBeNull()
  })

  it('leaves a scan another delivery holds, and takes it over once that lease expired', async () => {
    const { deps, jobsRepo, listFiles } = await depsWith([{ files: [file('Movies/A.mkv')], cursor: null }])
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: '', collectionType: 'movies', requestedByUserId: 'admin' },
      0,
    )
    // A delivery started the scan and its worker was stopped before it stored anything.
    expect(await jobsRepo.claim(scan.id, 'stopped-worker', 1, 1 + JOB_LEASE_MS)).not.toBeNull()
    expect(await processStorageScan(deps, scan.id, () => JOB_LEASE_MS)).toBe(false)
    expect(listFiles).not.toHaveBeenCalled()
    expect(await getStorageScan(deps, scan.id)).toMatchObject({ status: 'running', addedCount: 0 })

    expect(await processStorageScan(deps, scan.id, () => JOB_LEASE_MS + 2)).toBe(false)
    expect(await getStorageScan(deps, scan.id)).toMatchObject({ status: 'completed', addedCount: 1 })
    expect(jobsRepo.rows.get(scan.id)).toMatchObject({ attempts: 2 })
  })

  it('wakes again the scans whose queue message was lost or whose worker went away', async () => {
    const { deps, jobsRepo, jobQueue } = await depsWith([])
    const create = () =>
      createStorageScan(
        deps,
        { storageId: 'storage-1', path: '', collectionType: 'movies', requestedByUserId: 'admin' },
        0,
      )
    const [lost, abandoned, held] = [await create(), await create(), await create()]
    await jobsRepo.claim(abandoned.id, 'stopped-worker', 0, JOB_LEASE_MS)
    await jobsRepo.claim(held.id, 'working', 0, 2 * 60 * 60 * 1000)
    jobQueue.sent.length = 0
    expect(await recoverJobs(deps, 'storage_scan', 60 * 60 * 1000)).toBe(2)
    expect(jobQueue.sent.map((message) => message.jobId).sort()).toEqual([lost.id, abandoned.id].sort())
  })
})
