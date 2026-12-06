import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MediaSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import type { MediaFileRecord, StorageScanFileRecord, UnidentifiedFilesRepo } from './ports'
import { listUnidentifiedFiles, matchScanFile, scanFileCandidates, skipScanFile } from './scan-matches'

function scanFile(overrides: Partial<StorageScanFileRecord> = {}): StorageScanFileRecord {
  return {
    id: 'file-1',
    scanId: 'scan-1',
    storageId: 'storage-1',
    objectKey: 'Movies/Zone.of.Interest.2023.mkv',
    path: 'Movies/Zone.of.Interest.2023.mkv',
    name: 'Zone.of.Interest.2023.mkv',
    sizeBytes: 14_000,
    collectionType: 'movies',
    status: 'unidentified',
    reason: 'no_match',
    error: null,
    guess: { title: 'Zone of Interest', year: 2023, seasonNumber: null, episodeNumber: null },
    guessed: false,
    media: null,
    match: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  }
}

function fakeDeps(files: StorageScanFileRecord[], search: MediaSearchItem[] = []) {
  const rows = new Map(files.map((file) => [file.id, file]))
  const repo: UnidentifiedFilesRepo = {
    record: vi.fn(async () => true),
    get: async (id) => rows.get(id) ?? null,
    list: vi.fn(async ({ status }) => [...rows.values()].filter((file) => file.status === status)),
    resolve: vi.fn(async (id, patch) => {
      const row = rows.get(id)
      if (row?.status !== 'unidentified') return false
      rows.set(id, { ...row, status: patch.status, match: patch.match })
      return true
    }),
  }
  const indexed: MediaFileRecord[] = []
  const catalog = {
    removeUnidentifiedFile: vi.fn(async () => {}),
    addKnownFile: vi.fn(async () => {}),
  }
  const provider = {
    search: vi.fn(async () => search),
    imdbId: vi.fn(async () => 'tt7160372'),
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    unidentifiedFilesRepo: repo,
    mediaServerCatalog: catalog,
    mediaProvider: provider,
    mediaFilesRepo: {
      create: vi.fn(async (record: MediaFileRecord) => {
        indexed.push(record)
        return true
      }),
    },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
  } as unknown as Deps
  return { deps, rows, repo, catalog, provider, indexed }
}

const result = (id: number, title: string, year: string): MediaSearchItem => ({
  id,
  kind: 'movie',
  title,
  originalTitle: title,
  overview: '',
  posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
  backdropUrl: null,
  releaseYear: year,
  rating: null,
  genres: [],
})

describe('scan matches', () => {
  it('lists the unidentified files and guesses each from a TMDB search for its title', async () => {
    const { deps, provider } = fakeDeps(
      [scanFile(), scanFile({ id: 'file-2', status: 'skipped' })],
      [
        result(1, 'Other', '2023'),
        result(467244, 'The Zone of Interest', '2023'),
        result(2, 'Zone of Interest', '2023'),
      ],
    )
    expect((await listUnidentifiedFiles(deps, {})).map((file) => file.id)).toEqual(['file-1'])

    const candidates = await scanFileCandidates(deps, 'file-1')
    expect(provider.search).toHaveBeenCalledWith(expect.anything(), 'Zone of Interest')
    expect(candidates[0]).toMatchObject({ media: { id: 2 }, reason: 'title_and_year', best: true })
    expect(candidates.map((candidate) => candidate.media.id)).toEqual([2, 1, 467244])
  })

  it('does not search for a file whose name gave no title', async () => {
    const { deps, provider } = fakeDeps([
      scanFile({ guess: { title: ' ', year: null, seasonNumber: null, episodeNumber: null } }),
    ])
    expect(await scanFileCandidates(deps, 'file-1')).toEqual([])
    expect(provider.search).not.toHaveBeenCalled()
  })

  it('matches a file: it leaves the placeholder, joins the libraries as the title and is indexed', async () => {
    const { deps, rows, catalog, indexed } = fakeDeps([scanFile()])
    const matched = await matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 467244 }, 50)

    expect(matched).toMatchObject({ status: 'matched', match: { kind: 'movie', tmdbId: 467244 } })
    expect(catalog.removeUnidentifiedFile).toHaveBeenCalledWith('storage-1', 'Movies/Zone.of.Interest.2023.mkv')
    expect(catalog.addKnownFile).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'movie', tmdbId: 467244 },
      {
        storageId: 'storage-1',
        key: 'Movies/Zone.of.Interest.2023.mkv',
        path: 'Movies/Zone.of.Interest.2023.mkv',
        name: 'Zone.of.Interest.2023.mkv',
        sizeBytes: 14_000,
      },
    )
    expect(indexed).toEqual([
      expect.objectContaining({
        tmdbId: 467244,
        imdbId: 'tt7160372',
        mediaType: 'movie',
        storageId: 'storage-1',
        objectKey: 'Movies/Zone.of.Interest.2023.mkv',
        downloadId: null,
        createdAt: 50,
      }),
    ])
    expect(rows.get('file-1')?.status).toBe('matched')
    await expect(matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 1 })).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })

  it('matches an episode under its series', async () => {
    const { deps, catalog, indexed } = fakeDeps([scanFile({ collectionType: 'tvshows', name: 'S01E03.mkv' })])
    await matchScanFile(deps, 'file-1', { kind: 'tv', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3 })
    expect(catalog.addKnownFile).toHaveBeenCalledWith(
      expect.anything(),
      { kind: 'episode', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3 },
      expect.anything(),
    )
    expect(indexed[0]).toMatchObject({ mediaType: 'series', seasonNumber: 1, episodeNumber: 3 })
  })

  it('skips a file, and refuses a file that is missing or was resolved meanwhile', async () => {
    const { deps, rows, repo } = fakeDeps([scanFile()])
    expect(await skipScanFile(deps, 'file-1', 9)).toMatchObject({ status: 'skipped', updatedAt: 9 })
    expect(rows.get('file-1')?.status).toBe('skipped')
    await expect(skipScanFile(deps, 'missing')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(scanFileCandidates(deps, 'file-1')).rejects.toBeInstanceOf(ResourceConflictError)

    // Another administrator resolved it between the read and the write.
    rows.set('file-1', scanFile())
    vi.mocked(repo.resolve).mockResolvedValue(false)
    await expect(skipScanFile(deps, 'file-1')).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 1 })).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })
})
