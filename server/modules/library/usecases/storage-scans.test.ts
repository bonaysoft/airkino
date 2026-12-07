import { ResourceNotFoundError, ResourceUnavailableError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { inboxDeps } from '@server/modules/notifications/testing'
import { createMemorySiteSettings, type JobHandlers, recoverJobs, runJob } from '@server/modules/platform'
import { encryptConnectorPayload } from '@server/modules/platform/domain/connector-credentials'
import { createMemoryJobQueue, createMemoryJobsRepo } from '@server/modules/platform/testing'
import { JOB_LEASE_MS } from '@server/modules/platform/usecases/jobs'
import type { StorageGateway, StorageRecord, StoredFilePage } from '@server/modules/storage'
import type { Deps } from '@server/modules/views/usecases/deps'
import { testMediaKinds } from '@server/test-support/media-kinds'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ScannedFiles, StorageScanFileRecord, UnidentifiedFilesRepo } from '../ports'
import { scannedFiles as realScannedFiles } from '../repos/scanned-files'
import type { LibraryKind } from './kinds/kind'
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

async function processStorageScan(deps: Deps, scanId: string, now: () => number = Date.now): Promise<boolean> {
  const handlers = { storage_scan: (job) => runStorageScanJob(deps, SECRET, job, now) } as JobHandlers
  await runJob(deps, scanId, handlers, now)
  return (await deps.jobsRepo.get(scanId))?.status === 'queued'
}

function fakeScanFiles() {
  const rows = new Map<string, StorageScanFileRecord>()
  const repo: Pick<UnidentifiedFilesRepo, 'record' | 'forget'> = {
    async record(record) {
      const existing = rows.get(record.objectKey)
      if (existing && existing.status !== 'unidentified') return false
      rows.set(record.objectKey, { ...record, id: existing?.id ?? record.id })
      return true
    },
    async forget(_storageId, objectKey) {
      if (rows.get(objectKey)?.status === 'unidentified') rows.delete(objectKey)
    },
  }
  return { repo, rows }
}

const scannedFiles: ScannedFiles = {
  classify: (_type, path) => (path.endsWith('.nfo') ? 'other' : 'media'),
  read: (_type, path) =>
    path.endsWith('.nfo')
      ? null
      : { title: path.split('/').pop() ?? '', creator: null, year: null, seasonNumber: null, episodeNumber: null },
}

const PLACEMENT = { collection: 'movies' as const, items: [] }

afterEach(() => {
  vi.restoreAllMocks()
})

async function depsWith(
  pages: Array<StoredFilePage | Error>,
  locate: LibraryKind['locate'] = vi.fn(async () => PLACEMENT),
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
  const inbox = inboxDeps([
    { id: 'admin-1', role: 'admin' },
    { id: 'admin-2', role: 'admin' },
    { id: 'member', role: 'user' },
  ])
  const deps = {
    ...inbox,
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    storagesRepo: { getEnabled: async (id: string) => (id === storage.id ? storage : null) },
    storageGateways: { s3: { listFiles } },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
    libraryCatalog: {
      file: vi.fn(async () => ({ id: 'filed' })),
      fileSubtitle: vi.fn(async () => {}),
      filedPaths: async (_storageId: string, paths: readonly string[]) =>
        new Set(paths.filter((path) => path.includes('Old'))),
    },
    scannedFiles,
    jobsRepo,
    jobQueue,
    unidentifiedFilesRepo: scanFiles.repo,
    mediaKinds: { ...testMediaKinds, library: [{ ...testMediaKinds.video.library, locate }] },
  } as unknown as Deps
  return { deps, jobsRepo, jobQueue, scanFiles, listFiles, inbox: inbox.inboxRepo }
}

const file = (key: string) => ({ key, name: key.split('/').pop() as string, sizeBytes: 10 })

describe('storage scans', () => {
  it('tells each administrator what a finished scan found [spec: notifications/scan-finished]', async () => {
    const locate = vi.fn<LibraryKind['locate']>(async (_deps, source) => {
      const path = source.from === 'scan' ? source.path : ''
      if (path.includes('Bad')) throw new Error('TMDB down')
      return path.includes('Mystery') ? null : PLACEMENT
    })
    const { deps, inbox } = await depsWith(
      [
        {
          files: [file('Movies/Known.mkv'), file('Movies/Old.mkv'), file('Movies/Mystery.mkv'), file('Movies/Bad.mkv')],
          cursor: null,
        },
      ],
      locate,
    )
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Movies',
      collectionType: 'movies',
      requestedByUserId: 'admin-1',
    })
    expect(await processStorageScan(deps, scan.id)).toBe(false)
    expect(inbox.rows.map((row) => [row.userId, row.event, row.payload, row.link])).toEqual(
      ['admin-1', 'admin-2'].map((userId) => [
        userId,
        'storage-scan-finished',
        { path: 'Movies', scan: { added: 1, updated: 1, unidentified: 2, failed: 1 } },
        '/admin/storages',
      ]),
    )
  })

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

  it('files the videos of each page in the library, counting outcomes, until the listing ends', async () => {
    const locate = vi.fn<LibraryKind['locate']>(async (_deps, source) => {
      if (source.from === 'scan' && source.path.includes('Bad')) throw new Error('no match')
      return PLACEMENT
    })
    const { deps, jobsRepo, jobQueue } = await depsWith(
      [
        { files: [file('Movies/A.mkv'), file('Movies/a.nfo')], cursor: 'page-2' },
        { files: [file('Movies/Old.mkv'), file('Movies/Bad.mkv')], cursor: null },
      ],
      locate,
    )
    let clock = 10
    const now = () => clock++
    const scan = await createStorageScan(
      deps,
      { storageId: 'storage-1', path: 'Movies', collectionType: 'tvshows', requestedByUserId: 'admin' },
      1,
    )

    expect(await processStorageScan(deps, scan.id, now)).toBe(true)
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
    expect(locate).toHaveBeenCalledWith(deps, {
      from: 'scan',
      collectionType: 'tvshows',
      path: 'Movies/A.mkv',
      root: 'Movies',
      media: null,
      memo: expect.any(Map),
    })
    expect(deps.libraryCatalog.file).toHaveBeenCalledWith(PLACEMENT, {
      storageId: 'storage-1',
      key: 'Movies/A.mkv',
      path: 'Movies/A.mkv',
      name: 'A.mkv',
      sizeBytes: 10,
    })
    expect(await processStorageScan(deps, scan.id, now)).toBe(false)
  })

  it('keeps each video it could not identify, and does not offer a skipped one again [spec: library/scan-keeps-unidentified]', async () => {
    const locate = vi.fn<LibraryKind['locate']>(async (_deps, source) => {
      const path = source.from === 'scan' ? source.path : ''
      if (path.includes('Bad')) throw new Error('TMDB down')
      return path.includes('Mystery') ? null : PLACEMENT
    })
    const page = () => ({
      files: [file('Movies/Known.mkv'), file('Movies/Mystery.mkv'), file('Movies/Bad.mkv'), file('Movies/x.nfo')],
      cursor: null,
    })
    const { deps, scanFiles } = await depsWith([page(), page()], locate)
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Movies',
      collectionType: 'movies',
      requestedByUserId: 'admin',
    })
    expect(await processStorageScan(deps, scan.id)).toBe(false)

    expect(await getStorageScan(deps, scan.id)).toMatchObject({ addedCount: 1, failedCount: 1, unidentifiedCount: 2 })
    expect([...scanFiles.rows.values()]).toEqual([
      expect.objectContaining({
        scanId: scan.id,
        objectKey: 'Movies/Mystery.mkv',
        path: 'Movies/Mystery.mkv',
        name: 'Mystery.mkv',
        status: 'unidentified',
        reason: 'no_match',
        error: null,
        guess: { title: 'Mystery.mkv', creator: null, year: null, seasonNumber: null, episodeNumber: null },
      }),
      expect.objectContaining({ objectKey: 'Movies/Bad.mkv', reason: 'failed', error: 'TMDB down' }),
    ])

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
      vi.fn(async () => null),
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

  it('files an album folder found by its artist and title, searching once per folder [spec: library/scan-music-and-books]', async () => {
    const { deps, scanFiles } = await depsWith([
      {
        files: [
          file('Music/Radiohead/OK Computer/01 Airbag.flac'),
          file('Music/Radiohead/OK Computer/02 Paranoid Android.flac'),
          file('Music/Radiohead/OK Computer/cover.jpg'),
          file('Music/Nobody/Unknown Album/01 Song.flac'),
        ],
        cursor: null,
      },
    ])
    const albums = vi.fn(async (input: { q?: string; artist?: string }) => ({
      results:
        input.q === 'OK Computer'
          ? [
              {
                releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
                title: 'OK Computer',
                artist: 'Radiohead',
                artists: [{ name: 'Radiohead' }],
                releaseYear: '1997',
              },
            ]
          : [],
      page: 1,
      totalPages: 1,
      totalResults: 0,
    }))
    const tracks = [
      { discNumber: 1, trackNumber: 1, title: 'Airbag', recordingKey: null, durationMs: null },
      { discNumber: 1, trackNumber: 2, title: 'Paranoid Android', recordingKey: null, durationMs: null },
    ]
    Object.assign(deps, {
      scannedFiles: realScannedFiles,
      mediaKinds: testMediaKinds,
      composedMusicSearch: { albums },
      musicLibraryRepo: {
        findAlbum: async (albumKey: string) => ({
          itemId: 'album',
          albumKey,
          title: 'OK Computer',
          artist: 'Radiohead',
          artistKey: null,
          releaseYear: '1997',
          coverUrl: null,
          genres: [],
          tracks,
        }),
      },
    })
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Music',
      collectionType: 'music',
      requestedByUserId: 'admin-1',
    })
    await processStorageScan(deps, scan.id)

    expect(await getStorageScan(deps, scan.id)).toMatchObject({ addedCount: 2, unidentifiedCount: 1, failedCount: 0 })
    const filed = vi.mocked(deps.libraryCatalog.file).mock.calls.map(([placement]) => placement)
    expect(filed.map((placement) => [placement.collection, placement.items.at(-1)?.card?.title])).toEqual([
      ['music', 'Airbag'],
      ['music', 'Paranoid Android'],
    ])
    expect(albums.mock.calls.map(([input]) => [input.q, input.artist])).toEqual([
      ['OK Computer', 'Radiohead'],
      ['Unknown Album', 'Nobody'],
      ['Unknown Album', undefined],
    ])
    expect([...scanFiles.rows.values()]).toEqual([
      expect.objectContaining({
        path: 'Music/Nobody/Unknown Album/01 Song.flac',
        collectionType: 'music',
        guess: { title: 'Unknown Album', creator: 'Nobody', year: null, seasonNumber: null, episodeNumber: null },
        guessed: false,
      }),
    ])
  })

  it('stops offering a file once a later scan files it [spec: library/scan-keeps-unidentified]', async () => {
    let known = false
    const locate = vi.fn<LibraryKind['locate']>(async () => (known ? PLACEMENT : null))
    const { deps, scanFiles } = await depsWith(
      [
        { files: [file('Movies/Late.mkv')], cursor: null },
        { files: [file('Movies/Late.mkv')], cursor: null },
      ],
      locate,
    )
    const scanOnce = async () => {
      const scan = await createStorageScan(deps, {
        storageId: 'storage-1',
        path: 'Movies',
        collectionType: 'movies',
        requestedByUserId: 'admin-1',
      })
      await processStorageScan(deps, scan.id)
    }
    await scanOnce()
    expect([...scanFiles.rows.keys()]).toEqual(['Movies/Late.mkv'])
    known = true
    await scanOnce()
    expect(scanFiles.rows.size).toBe(0)
  })

  it('files a book by its title and author and keeps one its name does not settle [spec: library/scan-music-and-books]', async () => {
    const { deps, scanFiles } = await depsWith([
      { files: [file('Books/Dune - Frank Herbert.epub'), file('Books/Mystery Notes.pdf')], cursor: null },
    ])
    const work = {
      work: 'OL893415W',
      title: 'Dune',
      localizedTitle: null,
      authors: [{ id: null, name: 'Frank Herbert' }],
      languages: [],
      firstPublishYear: 1965,
      coverUrl: null,
      isbns13: [],
    }
    const read = vi.fn(async (kind: string, _path: string, params: URLSearchParams) => {
      if (kind === 'work') {
        return {
          ...work,
          requestedId: 'OL893415W',
          degraded: false,
          editions: [],
          subjects: [],
          description: null,
          originalTitle: null,
          thumbnailUrl: null,
          pages: null,
          publisher: null,
          series: null,
          translators: [],
          rating: null,
        }
      }
      const items = params.get('q')?.startsWith('Dune') ? [work] : []
      return { items, pagination: { page: 1, pageSize: 10, total: items.length, totalPages: 1 } }
    })
    Object.assign(deps, {
      scannedFiles: realScannedFiles,
      mediaKinds: testMediaKinds,
      composedBooks: { read },
      libraryCatalog: { ...deps.libraryCatalog, knows: vi.fn(async () => false) },
    })
    const scan = await createStorageScan(deps, {
      storageId: 'storage-1',
      path: 'Books',
      collectionType: 'books',
      requestedByUserId: 'admin-1',
    })
    await processStorageScan(deps, scan.id)

    expect(await getStorageScan(deps, scan.id)).toMatchObject({ addedCount: 1, unidentifiedCount: 1, failedCount: 0 })
    const [placement] = vi.mocked(deps.libraryCatalog.file).mock.calls[0] ?? []
    expect(placement?.collection).toBe('books')
    expect(placement?.items[0]?.card?.title).toBe('Dune')
    expect([...scanFiles.rows.values()].map((row) => [row.path, row.guess.title])).toEqual([
      ['Books/Mystery Notes.pdf', 'Mystery Notes'],
    ])
  })
})
