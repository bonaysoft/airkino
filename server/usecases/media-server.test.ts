import { encryptConnectorPayload } from '@server/domain/connector-credentials'
import { ResourceConflictError, ResourceUnavailableError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  backfillMediaServerCatalog,
  catalogArchivedFile,
  catalogIndexedFile,
  mediaServerTitle,
  storedFilePlayback,
} from './media-server'
import type { MediaFileRecord, MediaServerCatalog, StorageGateway, StorageRecord } from './ports'

const SECRET = '0123456789abcdef0123456789abcdef'

async function storageRecord(kind: StorageRecord['kind'] = 's3'): Promise<StorageRecord> {
  return {
    id: 'storage-1',
    name: 'Media',
    kind,
    endpoint: 'https://s3.example.test',
    bucket: 'media',
    region: 'auto',
    prefix: 'library',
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

function record(overrides: Partial<MediaFileRecord> = {}): MediaFileRecord {
  return {
    id: 'file-1',
    tmdbId: 550,
    imdbId: 'tt0137523',
    mediaType: 'movie',
    seasonNumber: null,
    episodeNumber: null,
    storageId: 'storage-1',
    objectKey: 'library/dl-1/Fight Club.mkv',
    fileName: 'Fight Club.mkv',
    sizeBytes: 6,
    quality: { resolution: '1080p', source: 'webdl' },
    infoHash: null,
    fileIdx: null,
    downloadId: 'dl-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

async function depsWith(input: { gateway?: Partial<StorageGateway>; uncatalogued?: MediaFileRecord[] } = {}) {
  const storage = await storageRecord()
  const catalog = {
    addKnownFile: vi.fn<MediaServerCatalog['addKnownFile']>(async () => {}),
    addScannedFile: vi.fn<MediaServerCatalog['addScannedFile']>(async () => ({ outcome: 'added', identified: true })),
    listUncataloguedFiles: vi.fn(async () => input.uncatalogued ?? []),
  }
  const gateway = {
    locateUpload: vi.fn(async (_config: unknown, objectKey: string) => objectKey),
    createDownloadLink: vi.fn(async () => 'https://s3.example.test/signed'),
    ...input.gateway,
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    storagesRepo: { getEnabled: async (id: string) => (id === storage.id ? storage : null) },
    storageGateways: { s3: gateway },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
    mediaServerCatalog: catalog,
  } as unknown as Deps
  return { deps, catalog, gateway }
}

describe('Jellyfin catalog of archived files', () => {
  it('names a film, an episode, and nothing for an episode it cannot place', () => {
    expect(mediaServerTitle(record())).toEqual({ kind: 'movie', tmdbId: 550 })
    expect(mediaServerTitle(record({ mediaType: 'series', tmdbId: 1399, seasonNumber: 1, episodeNumber: 2 }))).toEqual({
      kind: 'episode',
      tmdbId: 1399,
      seasonNumber: 1,
      episodeNumber: 2,
    })
    expect(mediaServerTitle(record({ mediaType: 'series', seasonNumber: 1, episodeNumber: null }))).toBeNull()
  })

  it('adds an archived file under its key in the storage, with the index path', async () => {
    const { deps, catalog, gateway } = await depsWith({
      gateway: { locateUpload: vi.fn(async () => 'library/Fight Club.mkv') },
    })
    expect(await catalogArchivedFile(deps, SECRET, record())).toBe(true)
    expect(gateway.locateUpload).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 's3' }),
      'library/dl-1/Fight Club.mkv',
    )
    expect(catalog.addKnownFile).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://tmdb-proxy.example.test/3' }),
      { kind: 'movie', tmdbId: 550 },
      {
        storageId: 'storage-1',
        key: 'library/Fight Club.mkv',
        path: 'library/dl-1/Fight Club.mkv',
        name: 'Fight Club.mkv',
        sizeBytes: 6,
      },
    )
  })

  it('skips an unplaceable episode and a file no longer in its storage', async () => {
    const { deps, catalog } = await depsWith({ gateway: { locateUpload: vi.fn(async () => null) } })
    expect(await catalogArchivedFile(deps, SECRET, record({ mediaType: 'series', episodeNumber: null }))).toBe(false)
    expect(await catalogArchivedFile(deps, SECRET, record())).toBe(false)
    expect(catalog.addKnownFile).not.toHaveBeenCalled()
  })

  it('logs and defers a file it cannot add as it is indexed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { deps } = await depsWith({ gateway: { locateUpload: vi.fn(async () => Promise.reject(new Error('down'))) } })
    await expect(catalogIndexedFile(deps, SECRET, record())).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('media_server.catalog.deferred'))
  })

  it('backfills uncatalogued files and counts the ones it could not add', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const locate = vi.fn(async (_config: unknown, key: string) => {
      if (key === 'gone') return null
      if (key === 'broken') throw new Error('down')
      return key
    })
    const { deps, catalog } = await depsWith({
      gateway: { locateUpload: locate },
      uncatalogued: [record(), record({ id: 'f2', objectKey: 'gone' }), record({ id: 'f3', objectKey: 'broken' })],
    })
    expect(await backfillMediaServerCatalog(deps, SECRET)).toEqual({ added: 1, failed: 2 })
    expect(catalog.listUncataloguedFiles).toHaveBeenCalledWith(25)
  })

  it('plays a file from a storage link, through the Worker without one, and refuses with neither', async () => {
    const { deps, gateway } = await depsWith()
    expect(await storedFilePlayback(deps, SECRET, 'storage-1', 'a/b.mkv')).toEqual({
      kind: 'redirect',
      location: 'https://s3.example.test/signed',
    })
    expect(gateway.createDownloadLink).toHaveBeenCalledWith(expect.anything(), {
      objectKey: 'a/b.mkv',
      expiresInSeconds: 3600,
    })
    const request = { url: 'https://drive.example.test/file', headers: { Authorization: 'Bearer t' } }
    const proxied = await depsWith({
      gateway: { createDownloadLink: undefined, createDownloadRequest: vi.fn(async () => request) },
    })
    expect(await storedFilePlayback(proxied.deps, SECRET, 'storage-1', 'a/b.mkv')).toEqual({ kind: 'proxy', request })
    const linkless = await depsWith({ gateway: { createDownloadLink: undefined } })
    await expect(storedFilePlayback(linkless.deps, SECRET, 'storage-1', 'a/b.mkv')).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
    const noGateways = { ...linkless.deps, storageGateways: undefined } as Deps
    await expect(storedFilePlayback(noGateways, SECRET, 'storage-1', 'a')).rejects.toBeInstanceOf(
      ResourceUnavailableError,
    )
  })
})
