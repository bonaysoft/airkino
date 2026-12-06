import type { ArchivedFile } from '@server/domain/media-file'
import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { backfillMediaFiles, indexCompletedUpload } from './media-files'
import type { MediaFileRecord, MediaFilesRepo } from './ports'

afterEach(() => vi.restoreAllMocks())

function archived(overrides: Partial<ArchivedFile>): ArchivedFile {
  return {
    downloadId: 'download-1',
    mediaKey: 'tmdb:movie:550',
    releaseTitle: 'Film 1080p BluRay',
    infoHash: 'abc',
    storageId: 'storage-1',
    objectKey: 'library/download-1/Film.mkv',
    fileName: 'Film.mkv',
    contentType: 'video/x-matroska',
    sizeBytes: 10,
    fileIdx: null,
    ...overrides,
  }
}

function depsWith(unindexed: ArchivedFile[], imdbIds: Record<string, string | null>) {
  const created: MediaFileRecord[] = []
  const repo: MediaFilesRepo = {
    async create(record) {
      if (created.some((row) => row.storageId === record.storageId && row.objectKey === record.objectKey)) return false
      created.push(record)
      return true
    },
    list: vi.fn(),
    get: vi.fn(),
    listByTitles: vi.fn(),
    countSeriesEpisodes: vi.fn(),
    listTitles: vi.fn(),
    listUnindexedArchivedFiles: vi.fn(async () =>
      unindexed.filter((file) => !created.some((row) => row.objectKey === file.objectKey)),
    ),
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaFilesRepo: repo,
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb.managed.test', providers: async () => ['tmdb'] },
    mediaProvider: {
      imdbId: vi.fn(async (_source: unknown, kind: string, id: number) => {
        const key = `${kind}:${id}`
        if (!(key in imdbIds)) throw new Error(`TMDB has no ${key}`)
        return imdbIds[key]
      }),
    },
  } as unknown as Deps
  return { deps, created }
}

describe('media index', () => {
  it('indexes a completed upload with the IMDb id TMDB gives', async () => {
    const { deps, created } = depsWith([], { 'tv:1399': 'tt0944947' })
    await indexCompletedUpload(
      deps,
      'credentials-secret',
      archived({
        mediaKey: 'tmdb:tv:1399',
        fileName: 'Show - S02E03.mkv',
        objectKey: 'k/Show - S02E03.mkv',
        fileIdx: 4,
      }),
    )
    expect(created).toEqual([
      expect.objectContaining({
        tmdbId: 1399,
        imdbId: 'tt0944947',
        mediaType: 'series',
        seasonNumber: 2,
        episodeNumber: 3,
        objectKey: 'k/Show - S02E03.mkv',
        infoHash: 'abc',
        fileIdx: 4,
        downloadId: 'download-1',
      }),
    ])
  })

  it('places an anime episode numbered from the start of the series at the TMDB episode that aired that day [spec: library/anime-absolute-number]', async () => {
    const { deps, created } = depsWith([], { 'tv:37854': 'tt0388629' })
    const schedule = vi.fn(async () => ({
      title: 'One Piece',
      posterUrl: null,
      animation: true,
      releases: [],
      externalIds: null,
      episodes: [
        { date: '2024-03-31', seasonNumber: 21, episodeNumber: 99, episodeTitle: null, seasonFinale: false },
        { date: '2024-04-07', seasonNumber: 22, episodeNumber: 2, episodeTitle: null, seasonFinale: false },
        { date: '2024-04-07', seasonNumber: 22, episodeNumber: 1, episodeTitle: null, seasonFinale: false },
      ],
    }))
    const airing = vi.fn(async (_baseUrl: string, _tmdbId: number, absolute: number) =>
      absolute === 1100 ? { date: '2024-04-07', sameDayBefore: 1 } : null,
    )
    const anime = {
      ...deps,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'anizip'],
      },
      mediaProvider: { ...deps.mediaProvider, schedule },
      animeEpisodes: { airing },
    } as unknown as Deps
    const onePiece = (fileName: string) =>
      archived({ mediaKey: 'tmdb:tv:37854', releaseTitle: null, fileName, objectKey: `k/${fileName}` })

    await indexCompletedUpload(anime, 'credentials-secret', onePiece('[SubsPlease] One Piece - 1100 (1080p).mkv'))
    await indexCompletedUpload(anime, 'credentials-secret', onePiece('[SubsPlease] One Piece - 1101 (1080p).mkv'))
    await indexCompletedUpload(anime, 'credentials-secret', onePiece('One Piece - S22E03.mkv'))

    expect(created.map((row) => [row.fileName, row.seasonNumber, row.episodeNumber])).toEqual([
      ['[SubsPlease] One Piece - 1100 (1080p).mkv', 22, 2],
      ['[SubsPlease] One Piece - 1101 (1080p).mkv', null, null],
      ['One Piece - S22E03.mkv', 22, 3],
    ])
    expect(airing.mock.calls).toEqual([
      ['https://airmeta.test/v1/anizip', 37854, 1100],
      ['https://airmeta.test/v1/anizip', 37854, 1101],
    ])
    expect(schedule).toHaveBeenCalledTimes(1)
    expect(schedule.mock.calls[0]).toEqual([expect.anything(), 'tv', 37854, { from: '2024-04-07', to: '2024-04-07' }])

    airing.mockClear()
    const unlisted = {
      ...anime,
      metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    } as unknown as Deps
    await indexCompletedUpload(unlisted, 'credentials-secret', onePiece('One Piece - 1102.mkv'))
    expect(created.at(-1)).toMatchObject({ seasonNumber: null, episodeNumber: null })
    expect(airing).not.toHaveBeenCalled()
  })

  it('sends an album track to the music index, and defers it without failing when MusicBrainz is down', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { deps, created } = depsWith([], {})
    const createFile = vi.fn(async () => true)
    Object.assign(deps, {
      metadataCloud: {
        baseUrl: () => 'https://mb.managed.test',
        providers: async () => ['musicbrainz'],
      },
      musicLibraryRepo: {
        findAlbum: async () => ({ id: 'album-1', tracks: [{ discNumber: 1, trackNumber: 1, title: 'Airbag' }] }),
        createFile,
      },
    })
    const track = archived({
      mediaKey: 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433',
      fileName: '01 Airbag.flac',
      objectKey: 'Music/Radiohead/OK Computer (1997)/01 Airbag.flac',
      contentType: 'audio/flac',
    })
    await indexCompletedUpload(deps, 'credentials-secret', track)
    expect(createFile).toHaveBeenCalledWith(expect.objectContaining({ albumId: 'album-1', title: 'Airbag' }))
    expect(created).toEqual([])

    createFile.mockRejectedValueOnce(new Error('D1 is down'))
    await expect(indexCompletedUpload(deps, 'credentials-secret', track)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('music_file.index.deferred'))
  })

  it('sends a book file to the book index, and defers it without failing when the index is down [spec: books/two-formats]', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { deps, created } = depsWith([], {})
    const createFile = vi.fn(async () => true)
    Object.assign(deps, {
      bookLibraryRepo: {
        findBook: async () => ({
          id: 'book-1',
          bookKey: 'openlibrary:work:OL82563W',
          title: 'Three-Body',
          authors: [],
        }),
        createFile,
      },
    })
    const file = archived({
      mediaKey: 'openlibrary:work:OL82563W',
      category: 'airkino:ebook',
      fileName: 'book.epub',
      objectKey: 'Ebooks/Liu Cixin/Three-Body/book.epub',
      contentType: 'application/epub+zip',
    })
    await indexCompletedUpload(deps, 'credentials-secret', file)
    expect(createFile).toHaveBeenCalledWith(expect.objectContaining({ bookId: 'book-1', format: 'ebook' }))
    expect(created).toEqual([])

    createFile.mockRejectedValueOnce(new Error('D1 is down'))
    await expect(indexCompletedUpload(deps, 'credentials-secret', file)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('book_file.index.deferred'))
  })

  it('leaves the upload unindexed, without failing it, when TMDB cannot be reached', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { deps, created } = depsWith([], {})
    await expect(indexCompletedUpload(deps, 'credentials-secret', archived({}))).resolves.toBeUndefined()
    expect(created).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('media_file.index.deferred'))
  })

  it('backfills unindexed uploads, skipping non-videos and keeping failures for the next run', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const files = [
      archived({ objectKey: 'a/Film.mkv' }),
      archived({ objectKey: 'a/Film.srt', fileName: 'Film.srt', contentType: null }),
      archived({ objectKey: 'b/Gone.mkv', mediaKey: 'tmdb:movie:404' }),
      archived({ objectKey: 'c/NoImdb.mkv', mediaKey: 'tmdb:movie:7' }),
    ]
    const { deps, created } = depsWith(files, { 'movie:550': 'tt0137523', 'movie:7': null })

    expect(await backfillMediaFiles(deps)).toEqual({ indexed: 2, failed: 1 })
    expect(created.map((row) => [row.objectKey, row.imdbId])).toEqual([
      ['a/Film.mkv', 'tt0137523'],
      ['c/NoImdb.mkv', null],
    ])
    expect(await backfillMediaFiles(deps)).toEqual({ indexed: 0, failed: 1 })
  })
})
