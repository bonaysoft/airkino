import type { ArchivedFile } from '@server/kernel/domain/media-file'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import { openStoredFile, requireStorageGateway } from '@server/modules/storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryDeps as Deps } from './deps'
import {
  backfillLibraryFiles,
  fileArchivedFile,
  fileCompletedUpload,
  removeLibraryFile,
  storedFilePlayback,
} from './library-files'
import { claimMetadataRead } from './metadata-read-lease'

vi.mock('@server/modules/storage', () => ({
  resolveStorageConfig: vi.fn(async () => ({ config: { kind: 's3' } })),
  openStoredFile: vi.fn(),
  requireStorageGateway: vi.fn(),
}))
vi.mock('./metadata-read-lease', () => ({ claimMetadataRead: vi.fn() }))
vi.mock('@server/modules/metadata', () => ({
  metadataCooldownUntil: vi.fn(async () => null),
  noteMetadataBusy: vi.fn(async () => true),
}))

const file = (over: Partial<ArchivedFile> = {}): ArchivedFile => ({
  downloadId: 'dl1',
  mediaKey: 'tmdb:movie:550',
  releaseTitle: 'Fight Club 1999 1080p',
  infoHash: null,
  storageId: 'st1',
  objectKey: 'films/Fight Club.mkv',
  fileName: 'Fight Club.mkv',
  contentType: 'video/x-matroska',
  sizeBytes: 100,
  fileIdx: null,
  category: null,
  ...over,
})

const placement = { kind: 'movie' }
/** The one media kind, which owns every download unless a test says otherwise. */
const kind = { owns: vi.fn(), locate: vi.fn() }
const locateUpload = vi.fn()

function makeDeps(overrides: Record<string, unknown> = {}) {
  const libraryCatalog = {
    file: vi.fn(async () => ({ id: 'f'.repeat(32) })),
    removeFile: vi.fn(async () => true),
  }
  const downloadUploadsRepo = {
    listUnfiled: vi.fn(async () => [] as Array<ArchivedFile & { uploadId: string }>),
    deferFiling: vi.fn(async () => undefined),
  }
  return {
    deps: {
      libraryCatalog,
      unfiledUploads: downloadUploadsRepo,
      leases: {},
      mediaKinds: { library: [kind] },
      ...overrides,
    } as unknown as Deps,
    libraryCatalog,
    downloadUploadsRepo,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  kind.owns.mockReturnValue(true)
  kind.locate.mockResolvedValue(placement)
  locateUpload.mockResolvedValue('object-key')
  vi.mocked(requireStorageGateway).mockReturnValue({ locateUpload } as never)
  vi.mocked(claimMetadataRead).mockResolvedValue(async () => undefined)
  vi.mocked(metadataCooldownUntil).mockResolvedValue(null)
})

describe('fileArchivedFile', () => {
  it('files a download’s file where its kind places it', async () => {
    const { deps, libraryCatalog } = makeDeps()
    await expect(fileArchivedFile(deps, 'secret', file())).resolves.toEqual({ id: 'f'.repeat(32) })
    expect(kind.locate).toHaveBeenCalledWith(deps, { from: 'download', file: file() })
    expect(libraryCatalog.file).toHaveBeenCalledWith(placement, {
      storageId: 'st1',
      key: 'object-key',
      path: 'films/Fight Club.mkv',
      name: 'Fight Club.mkv',
      sizeBytes: 100,
    })
  })

  it('files nothing for a download of no kind, a missing object, or one the kind does not place', async () => {
    const { deps, libraryCatalog } = makeDeps()
    kind.owns.mockReturnValueOnce(false)
    await expect(fileArchivedFile(deps, 'secret', file())).resolves.toBeNull()
    locateUpload.mockResolvedValueOnce(null)
    await expect(fileArchivedFile(deps, 'secret', file())).resolves.toBeNull()
    kind.locate.mockResolvedValueOnce(null)
    await expect(fileArchivedFile(deps, 'secret', file())).resolves.toBeNull()
    expect(libraryCatalog.file).not.toHaveBeenCalled()
  })
})

describe('fileCompletedUpload', () => {
  it('does not fail the upload when filing fails', async () => {
    const { deps } = makeDeps()
    kind.locate.mockRejectedValueOnce(new TypeError('offline'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(fileCompletedUpload(deps, 'secret', file())).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"errorClass":"TypeError"'))
    warn.mockRestore()
  })
})

describe('backfillLibraryFiles', () => {
  const now = 1_000_000

  it('files unfiled uploads and defers the ones that file nothing or fail', async () => {
    const { deps, downloadUploadsRepo } = makeDeps()
    downloadUploadsRepo.listUnfiled.mockResolvedValue([
      { ...file(), uploadId: 'u1' },
      { ...file({ downloadId: 'dl2' }), uploadId: 'u2' },
      { ...file({ downloadId: 'dl3' }), uploadId: 'u3' },
    ])
    kind.locate.mockResolvedValueOnce(placement).mockResolvedValueOnce(null).mockRejectedValueOnce('boom')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    await expect(backfillLibraryFiles(deps, 'secret', now)).resolves.toEqual({ filed: 1, failed: 1 })
    expect(downloadUploadsRepo.deferFiling).toHaveBeenCalledWith('u2', now + 24 * 3_600_000)
    expect(downloadUploadsRepo.deferFiling).toHaveBeenCalledWith('u3', now + 3_600_000)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"errorClass":"UnknownError"'))
    expect(info).toHaveBeenCalledWith(expect.stringContaining('library_file.backfill.completed'))
    warn.mockRestore()
    info.mockRestore()
  })

  it('stops at a busy metadata service and waits as long as it asks', async () => {
    const { deps, downloadUploadsRepo } = makeDeps()
    downloadUploadsRepo.listUnfiled.mockResolvedValue([
      { ...file(), uploadId: 'u1' },
      { ...file({ downloadId: 'dl2' }), uploadId: 'u2' },
    ])
    const busy = new MetadataBusyError(60)
    kind.locate.mockRejectedValueOnce(busy)
    await expect(backfillLibraryFiles(deps, 'secret', now)).resolves.toEqual({ filed: 0, failed: 0 })
    expect(noteMetadataBusy).toHaveBeenCalledWith(deps, busy, now)
    expect(downloadUploadsRepo.deferFiling).toHaveBeenCalledTimes(1)
    expect(downloadUploadsRepo.deferFiling).toHaveBeenCalledWith('u1', now + 60_000)
  })

  it('does nothing during a metadata cooldown, while another run holds the lease, or without uploads', async () => {
    const { deps, downloadUploadsRepo } = makeDeps()
    vi.mocked(metadataCooldownUntil).mockResolvedValueOnce(now + 1)
    await expect(backfillLibraryFiles(deps, 'secret', now)).resolves.toEqual({ filed: 0, failed: 0 })
    vi.mocked(claimMetadataRead).mockResolvedValueOnce(null)
    await expect(backfillLibraryFiles(deps, 'secret', now)).resolves.toEqual({ filed: 0, failed: 0 })
    expect(downloadUploadsRepo.listUnfiled).not.toHaveBeenCalled()
    const bare = makeDeps({ unfiledUploads: undefined })
    await expect(backfillLibraryFiles(bare.deps, 'secret', now)).resolves.toEqual({ filed: 0, failed: 0 })
  })
})

describe('removeLibraryFile', () => {
  it('removes a held file and reports an unknown one', async () => {
    const { deps, libraryCatalog } = makeDeps()
    await expect(removeLibraryFile(deps, 'a'.repeat(32))).resolves.toBeUndefined()
    libraryCatalog.removeFile.mockResolvedValueOnce(false)
    await expect(removeLibraryFile(deps, 'b'.repeat(32))).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})

describe('storedFilePlayback', () => {
  it('opens a located stored file for a player', async () => {
    const { deps } = makeDeps()
    const access = { kind: 'redirect', url: 'https://cdn.example/x' }
    vi.mocked(openStoredFile).mockResolvedValueOnce(access as never)
    await expect(storedFilePlayback(deps, 'secret', 'st1', 'key')).resolves.toBe(access)
    expect(openStoredFile).toHaveBeenCalledWith(deps, 'secret', { storageId: 'st1', objectKey: 'key', located: true })
  })

  it('refuses a storage that cannot be played from, and a missing file', async () => {
    const { deps } = makeDeps()
    vi.mocked(openStoredFile).mockResolvedValueOnce({ kind: 'unsupported', storage: 'zpan' } as never)
    await expect(storedFilePlayback(deps, 'secret', 'st1', 'key')).rejects.toBeInstanceOf(ResourceConflictError)
    vi.mocked(openStoredFile).mockResolvedValueOnce({ kind: 'missing' } as never)
    await expect(storedFilePlayback(deps, 'secret', 'st1', 'key')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })
})
