import type { ArchivedFile } from '@server/kernel/domain/media-file'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { noteMetadataBusy } from '@server/modules/metadata'
import { openStoredFile, requireStorageGateway } from '@server/modules/storage'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryDeps as Deps } from './deps'
import { fileArchivedFile, fileDownloadedFile, removeLibraryFile, storedFilePlayback } from './library-files'

vi.mock('@server/modules/storage', () => ({
  resolveStorageConfig: vi.fn(async () => ({ config: { kind: 's3' } })),
  openStoredFile: vi.fn(),
  requireStorageGateway: vi.fn(),
}))
vi.mock('@server/modules/metadata', () => ({ noteMetadataBusy: vi.fn(async () => true) }))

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
  const events = { publish: vi.fn(async () => undefined) }
  return {
    deps: {
      libraryCatalog,
      events,
      mediaKinds: { library: [kind] },
      ...overrides,
    } as unknown as Deps,
    libraryCatalog,
    events,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  kind.owns.mockReturnValue(true)
  kind.locate.mockResolvedValue(placement)
  locateUpload.mockResolvedValue('object-key')
  vi.mocked(requireStorageGateway).mockReturnValue({ locateUpload } as never)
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

describe('fileDownloadedFile', () => {
  it('files what a download archived and says so with file.filed', async () => {
    const { deps, events } = makeDeps()
    await fileDownloadedFile(deps, 'secret', file())
    expect(events.publish).toHaveBeenCalledWith({
      name: 'file.filed',
      payload: { fileId: 'f'.repeat(32), downloadId: 'dl1' },
    })
  })

  it('publishes nothing for a file the library does not hold', async () => {
    const { deps, events } = makeDeps()
    kind.owns.mockReturnValueOnce(false)
    await fileDownloadedFile(deps, 'secret', file())
    expect(events.publish).not.toHaveBeenCalled()
  })

  it('throws a failure so the filing is retried, and holds the cooldown for a busy AirMeta', async () => {
    const { deps, events } = makeDeps()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    kind.locate.mockRejectedValueOnce(new TypeError('offline'))
    await expect(fileDownloadedFile(deps, 'secret', file())).rejects.toBeInstanceOf(TypeError)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('"errorClass":"TypeError"'))
    expect(noteMetadataBusy).not.toHaveBeenCalled()

    const busy = new MetadataBusyError(60)
    kind.locate.mockRejectedValueOnce(busy)
    await expect(fileDownloadedFile(deps, 'secret', file())).rejects.toBe(busy)
    expect(noteMetadataBusy).toHaveBeenCalledWith(deps, busy, expect.any(Number))
    kind.locate.mockRejectedValueOnce('boom')
    await expect(fileDownloadedFile(deps, 'secret', file())).rejects.toBe('boom')
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('"errorClass":"UnknownError"'))
    expect(events.publish).not.toHaveBeenCalled()
    warn.mockRestore()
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
