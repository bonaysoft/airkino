import { IdempotencyConflictError, NoArchivableFilesError, ResourceConflictError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { encryptConnectorPayload } from '@server/modules/platform/domain/connector-credentials'
import type { DomainEvent } from '@server/modules/platform/ports'
import type { StorageRecord } from '@server/modules/storage'
import { testMediaKinds } from '@server/test-support/media-kinds'
import { describe, expect, it, vi } from 'vitest'
import type { DownloadRecord } from '../domain/download'
import type { DownloadUploadRecord } from '../ports'
import type { Deps } from './deps'
import { UploadTokenScopeMismatchError } from './download-upload-token'
import {
  cancelDownloadUpload,
  completeDownloadUpload,
  createDownloadUploadPartGrants,
  getDownloadUpload,
  submitDownloadManifest,
} from './download-uploads'

// A book download's folder is named after the book AirMeta describes.
const getBook = vi.hoisted(() => vi.fn())
// What a download publishes: what it archived, then that it completed.
const published: DomainEvent[] = []
const settled: string[] = []
vi.mock('@server/modules/metadata/usecases/books', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@server/modules/metadata/usecases/books')>()),
  getBook,
}))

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
    capacityBytes: null,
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
    downloaderNodeId: null,
    queueReason: null,
    isAutoRouted: false,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    completedAt: null,
    requestId: null,
    forUserId: null,
    indexerId: null,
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

  settled.length = 0
  published.length = 0
  const completedRequestDownloads = settled
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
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
    mediaKinds: testMediaKinds,
    // What follows a download is the requests' and the library's, who subscribe to its events.
    events: {
      async publish(event: DomainEvent) {
        published.push(event)
        if (event.name === 'download.completed') settled.push(String(event.payload.downloadId))
      },
    },
  } as unknown as Deps

  const setDownload = (patch: Partial<DownloadRecord>) => {
    download = { ...download, ...patch }
  }
  return { deps, storageGateway, streamBuffer, getDownload: () => download, setDownload, completedRequestDownloads }
}

describe('download upload usecases', () => {
  const claims = {
    downloadId: 'download-1',
    storageId: 'storage-1',
    downloaderId: 'downloader-1',
    userId: 'user-1',
    exp: Date.now() + 60_000,
  }
  const movie = { path: 'movie.mkv', sizeBytes: 100, fileIdx: null }
  // No media provider is wired, so the title lookup fails and the release title names the film.
  const plannedKey = 'airkino/Movies/Movie [tmdbid-1]/Movie.mkv'

  async function submitOne(
    deps: Deps,
    overrides: { sizeBytes?: number; partSizeBytes?: number; claims?: typeof claims } = {},
  ) {
    const [entry] = await submitDownloadManifest(deps, SECRET, overrides.claims ?? claims, {
      downloadId: 'download-1',
      files: [{ ...movie, sizeBytes: overrides.sizeBytes ?? 100 }],
      partSizeBytes: overrides.partSizeBytes ?? 50,
    })
    return entry
  }

  it('enforces upload token scope and completes multipart upload lifecycle', async () => {
    const { deps, getDownload, completedRequestDownloads } = await createUploadDeps()

    await expect(submitOne(deps, { claims: { ...claims, downloadId: 'other-dl' } })).rejects.toBeInstanceOf(
      UploadTokenScopeMismatchError,
    )

    const created = await submitOne(deps)
    expect(created.sourcePath).toBe('movie.mkv')
    expect(created.upload.partCount).toBe(2)
    expect(created.upload.parts).toHaveLength(2)
    expect(created.upload.objectKey).toBe(plannedKey)

    const replayed = await submitOne(deps)
    expect(replayed.upload.id).toBe(created.upload.id)

    await expect(submitOne(deps, { sizeBytes: 200 })).rejects.toBeInstanceOf(IdempotencyConflictError)

    const grants = await createDownloadUploadPartGrants(deps, SECRET, claims, 'download-1', created.upload.id, [2])
    expect(grants.grants).toHaveLength(1)
    expect(grants.grants[0]?.partNumber).toBe(2)

    const fetched = await getDownloadUpload(deps, claims, 'download-1', created.upload.id)
    expect(fetched.id).toBe(created.upload.id)

    const completed = await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])
    expect(completed.created).toBe(true)
    expect(completed.session.status).toBe('completed')
    expect(getDownload().status).toBe('completed')
    expect(getDownload().resultObjectId).toBe(plannedKey)
    expect(completedRequestDownloads).toEqual(['download-1'])
    // The file is published as archived before the download as completed, so the library files
    // it before the requests settle the request (composition.ts lists them so).
    expect(published.map((event) => event.name)).toEqual(['download.archived', 'download.completed'])
    expect(published[0]?.payload).toMatchObject({
      downloadId: 'download-1',
      storageId: 'storage-1',
      objectKey: plannedKey,
      fileName: 'Movie.mkv',
      category: null,
    })
    expect(published[1]?.payload).toEqual({ downloadId: 'download-1', requestId: null, releaseTitle: 'Movie' })

    const completedReplay = await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])
    expect(completedReplay.created).toBe(false)

    await expect(cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id)).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })

  it('completes the download when the node reports progress while the storage finishes the file [spec: downloads/stream-archived-handoff]', async () => {
    const { deps, storageGateway, getDownload, setDownload, streamBuffer } = await createUploadDeps()
    const created = await submitOne(deps)
    // The node's task.progress frame lands while the storage assembles the parts.
    storageGateway.completeMultipartUpload.mockImplementationOnce(async () => {
      setDownload({ storageUploadedBytes: 100, updatedAt: '2026-11-30T00:00:05.000Z' })
      return { etag: '"final-etag"' }
    })

    await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])

    expect(getDownload().status).toBe('completed')
    expect(getDownload().resultObjectId).toBe(plannedKey)
    expect(streamBuffer.deleteDownload).toHaveBeenCalledWith('download-1')
  })

  it('completes a download left running when the node sends the finished file again [spec: downloads/stream-archived-handoff]', async () => {
    const { deps, storageGateway, getDownload, setDownload } = await createUploadDeps()
    const created = await submitOne(deps)
    const parts = [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ]
    await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, parts)
    // A download that an earlier release lost the completion of.
    setDownload({ status: 'running', resultObjectId: null, completedAt: null })

    const replay = await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, parts)

    expect(replay.created).toBe(false)
    expect(storageGateway.completeMultipartUpload).toHaveBeenCalledTimes(1)
    expect(getDownload().status).toBe('completed')
    expect(getDownload().resultObjectId).toBe(plannedKey)
  })

  it('leaves a download canceled while the storage finished its file canceled', async () => {
    const { deps, storageGateway, getDownload, setDownload } = await createUploadDeps()
    const created = await submitOne(deps)
    storageGateway.completeMultipartUpload.mockImplementationOnce(async () => {
      setDownload({ status: 'canceled', updatedAt: '2026-11-30T00:00:05.000Z' })
      return { etag: '"final-etag"' }
    })

    await completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, [
      { partNumber: 1, etag: '"e1"' },
      { partNumber: 2, etag: '"e2"' },
    ])

    expect(getDownload().status).toBe('canceled')
  })

  it('leaves junk files out and stores each kept file at its planned path under the prefix', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    const entries = await submitDownloadManifest(deps, SECRET, claims, {
      downloadId: 'download-1',
      files: [
        { path: 'Release/movie.mkv', sizeBytes: 100, fileIdx: 0 },
        { path: 'Release/Sample/sample.mkv', sizeBytes: 10, fileIdx: 1 },
        { path: 'Release/readme.nfo', sizeBytes: 1, fileIdx: 2 },
        { path: 'Release/.hidden.mkv', sizeBytes: 5, fileIdx: 3 },
      ],
      partSizeBytes: 50,
    })

    expect(entries.map((entry) => entry.sourcePath)).toEqual(['Release/movie.mkv'])
    expect(entries[0]?.upload.objectKey).toBe(plannedKey)
    expect(entries[0]?.upload.fileName).toBe('Movie.mkv')
    expect(storageGateway.createMultipartUpload).toHaveBeenCalledTimes(1)
    expect(storageGateway.createMultipartUpload).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ objectKey: plannedKey, fileName: 'Movie.mkv', totalBytes: 100 }),
    )
  })

  it('rejects a manifest with no archivable file', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    await expect(
      submitDownloadManifest(deps, SECRET, claims, {
        downloadId: 'download-1',
        files: [
          { path: 'Sample/sample.mkv', sizeBytes: 10, fileIdx: null },
          { path: 'cover.jpg', sizeBytes: 1, fileIdx: null },
        ],
      }),
    ).rejects.toBeInstanceOf(NoArchivableFilesError)
    expect(storageGateway.createMultipartUpload).not.toHaveBeenCalled()
  })

  it('hands a resumable storage its upload URL so the agent sends the bytes in order', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    Object.assign(storageGateway, { uploadMode: 'content_range' })

    const created = await submitOne(deps)

    expect(created.upload.uploadMode).toBe('content_range')
    expect(created.upload.uploadUrl).toBe('provider-up-1')

    const multipart = await createUploadDeps()
    const plain = await submitOne(multipart.deps)
    expect(plain.upload.uploadMode).toBeUndefined()
    expect(plain.upload.uploadUrl).toBeUndefined()
  })

  it('cancels an open upload session idempotently', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    const created = await submitOne(deps)

    const canceled = await cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id)
    expect(canceled.created).toBe(true)
    expect(canceled.session.status).toBe('canceled')
    expect(storageGateway.abortMultipartUpload).toHaveBeenCalledOnce()

    const replay = await cancelDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id)
    expect(replay.created).toBe(false)

    await expect(
      createDownloadUploadPartGrants(deps, SECRET, claims, 'download-1', created.upload.id, [1]),
    ).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(
      completeDownloadUpload(deps, SECRET, claims, 'download-1', created.upload.id, [{ partNumber: 1, etag: '"e1"' }]),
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

    const { upload: session } = await submitOne(deps, { sizeBytes: 128, partSizeBytes: undefined })
    expect(session.status).toBe('completed')
    expect(session.resultEtag).toBe('"instant-etag"')
    expect(session.parts).toEqual([])
    expect(getDownload().status).toBe('completed')
    expect(completedRequestDownloads).toEqual(['download-1'])
    // [spec: downloads/stream-buffer-cleanup] an archived download's buffered pieces go at once.
    expect(streamBuffer.deleteDownload).toHaveBeenCalledWith('download-1')
  })

  it('names a film by its TMDB title and year', async () => {
    const { deps } = await createUploadDeps()
    Object.assign(deps, {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataCloud: { baseUrl: () => 'https://tmdb.example.test', providers: async () => ['tmdb'] },
      mediaProvider: { details: async () => ({ title: '寻龙记', englishTitle: 'Sintel', releaseYear: '2010' }) },
    })

    const { upload } = await submitOne(deps)
    expect(upload.objectKey).toBe('airkino/Movies/Sintel (2010) [tmdbid-1]/Sintel (2010).mkv')
  })

  it.each([
    [
      { category: 'airkino:music', targetSubdirectory: 'Artist/Album' },
      'track.flac',
      'airkino/Music/Artist/Album/track.flac',
    ],
    [{ category: 'airkino:ebook' }, 'book.epub', 'airkino/Ebooks/Release/book.epub'],
    [{ category: 'airkino:audiobook' }, 'chapter.m4b', 'airkino/Audiobooks/Release/chapter.m4b'],
    [{}, 'clip.mp4', 'airkino/Downloads/Release/clip.mp4'],
  ])('lays out a %o download under its category folder', async (spec, path, objectKey) => {
    const { deps, setDownload, getDownload } = await createUploadDeps()
    setDownload({ resourceKey: '', spec: { ...getDownload().spec, title: 'Release', ...spec } })

    const [entry] = await submitDownloadManifest(deps, SECRET, claims, {
      downloadId: 'download-1',
      files: [{ path, sizeBytes: 100, fileIdx: null }],
    })
    expect(entry.upload.objectKey).toBe(objectKey)
  })

  it('files an album request under Music/Artist/Album (Year), or under its release title without MusicBrainz [spec: music/album-auto-library]', async () => {
    const albumKey = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
    for (const [details, objectKey] of [
      [
        async () => ({
          title: 'OK Computer',
          artist: 'Radiohead',
          artists: [],
          releaseYear: '1997',
          releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
          preferredRelease: { mbid: '0b6b4ba0-d36f-47bd-b4ea-6a5b91842d29' },
          coverArt: { frontUrl: null, frontThumbnailUrl: null },
          media: [],
        }),
        'airkino/Music/Radiohead/OK Computer (1997)/CD1/01 Airbag.flac',
      ],
      [
        async () => {
          throw new Error('MusicBrainz is down')
        },
        'airkino/Music/Radiohead - OK Computer/CD1/01 Airbag.flac',
      ],
    ] as const) {
      const { deps, setDownload, getDownload } = await createUploadDeps()
      Object.assign(deps, {
        mediaSourcesRepo: { findEnabled: async () => null },
        metadataCloud: {
          baseUrl: () => 'https://mb.example.test',
          providers: async () => ['musicbrainz'],
        },
        musicLibraryRepo: {
          findAlbum: async () => null,
          upsertAlbum: async (album: object) => ({ ...album, id: 'a' }),
        },
        musicProvider: { details },
      })
      setDownload({ resourceKey: albumKey, spec: { ...getDownload().spec, title: 'Radiohead - OK Computer' } })
      const entries = await submitDownloadManifest(deps, SECRET, claims, {
        downloadId: 'download-1',
        files: [
          { path: 'Release/CD1/01 Airbag.flac', sizeBytes: 100, fileIdx: 0 },
          { path: 'Release/cover.jpg', sizeBytes: 10, fileIdx: 1 },
        ],
      })
      expect(entries.map((entry) => entry.upload.objectKey)).toEqual([objectKey])
    }
  })

  it('files a Netease song under the MusicBrainz album it was matched to, and an unmatched one where the connector put it [spec: music/playlist-song-in-library]', async () => {
    const albumKey = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
    for (const [musicbrainz, objectKey] of [
      [
        { status: 'matched', recordingKey: 'musicbrainz:recording:r', albumKey },
        'airkino/Music/Radiohead/OK Computer (1997)/02 Paranoid Android.flac',
      ],
      [
        { status: 'not_found', recordingKey: null, albumKey: null },
        'airkino/Music/Radiohead/OK Computer/02 Paranoid Android.flac',
      ],
    ] as const) {
      const { deps, setDownload, getDownload } = await createUploadDeps()
      Object.assign(deps, {
        mediaSourcesRepo: { findEnabled: async () => null },
        metadataCloud: {
          baseUrl: () => 'https://mb.example.test',
          providers: async () => ['musicbrainz'],
        },
        songsRepo: { findByMediaKey: async () => ({ musicbrainz }) },
        musicLibraryRepo: {
          findAlbum: async () => null,
          upsertAlbum: async (album: object) => ({ ...album, id: 'a' }),
        },
        musicProvider: {
          details: async () => ({
            title: 'OK Computer',
            artist: 'Radiohead',
            artists: [],
            releaseYear: '1997',
            releaseGroupMbid: 'b1392450-e666-3926-a536-22c65f834433',
            preferredRelease: { mbid: '0b6b4ba0-d36f-47bd-b4ea-6a5b91842d29' },
            coverArt: { frontUrl: null, frontThumbnailUrl: null },
            media: [],
          }),
        },
      })
      setDownload({
        resourceKind: 'music_track',
        resourceKey: 'netease:track:1',
        spec: {
          ...getDownload().spec,
          title: '02 Paranoid Android.flac',
          category: 'airkino:music',
          targetSubdirectory: 'Radiohead/OK Computer',
        },
      })
      const entries = await submitDownloadManifest(deps, SECRET, claims, {
        downloadId: 'download-1',
        files: [{ path: '02 Paranoid Android.flac', sizeBytes: 100, fileIdx: 0 }],
      })
      expect(entries.map((entry) => entry.upload.objectKey)).toEqual([objectKey])
    }
  })

  it('files a book request under Ebooks or Audiobooks/Author/Title (Year), keeping only the asked-for kind [spec: books/get-whole]', async () => {
    const bookKey = 'openlibrary:work:OL82563W'
    const book = { degraded: false, title: 'The Three-Body Problem', authors: ['Liu Cixin'], firstPublishYear: 2008 }
    for (const [category, findBook, objectKeys] of [
      [
        'airkino:audiobook',
        async () => book,
        ['airkino/Audiobooks/Liu Cixin/The Three-Body Problem (2008)/01 Chapter One.mp3'],
      ],
      ['airkino:ebook', async () => book, ['airkino/Ebooks/Liu Cixin/The Three-Body Problem (2008)/book.epub']],
      [
        'airkino:ebook',
        async () => {
          throw new Error('D1 is down')
        },
        ['airkino/Ebooks/Three-Body/book.epub'],
      ],
    ] as const) {
      const { deps, setDownload, getDownload } = await createUploadDeps()
      getBook.mockImplementation(findBook)
      const describe = vi.fn(async () => undefined)
      Object.assign(deps, { libraryCatalog: { describe } })
      setDownload({ resourceKey: bookKey, spec: { ...getDownload().spec, title: 'Three-Body', category } })
      const entries = await submitDownloadManifest(deps, SECRET, claims, {
        downloadId: 'download-1',
        files: [
          { path: 'Release/01 Chapter One.mp3', sizeBytes: 100, fileIdx: 0 },
          { path: 'Release/book.epub', sizeBytes: 100, fileIdx: 1 },
          { path: 'Release/cover.jpg', sizeBytes: 10, fileIdx: 2 },
        ],
      })
      expect(entries.map((entry) => entry.upload.objectKey)).toEqual(objectKeys)
      // The library keeps the book it read for the folder, so filing the files reads it no more.
      expect(describe).toHaveBeenCalledTimes(objectKeys[0].includes('Liu Cixin') ? 1 : 0)
    }
  })

  it('returns the session another request opened for the same file at the same moment', async () => {
    const { deps, storageGateway } = await createUploadDeps()
    const repo = deps.downloadUploadsRepo as NonNullable<Deps['downloadUploadsRepo']>
    const create = repo.create.bind(repo)
    repo.create = async (record) => {
      await create(record)
      return false
    }

    const first = await submitOne(deps)
    expect(first.upload.objectKey).toBe(plannedKey)
    expect(storageGateway.createMultipartUpload).toHaveBeenCalledTimes(1)
  })
})
