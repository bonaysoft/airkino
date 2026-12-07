import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { Deps } from '@server/modules/views/usecases/deps'
import { testMediaKinds } from '@server/test-support/media-kinds'
import type { MediaSearchItem } from '@shared/types/metadata'
import { describe, expect, it, vi } from 'vitest'
import { episodeKey, movieKey, PROVIDERS, seriesKey } from '../domain/item-keys'
import type { FilePlacement, StorageScanFileRecord, StoredObject, UnidentifiedFilesRepo } from '../ports'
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
    list: vi.fn(async ({ status, limit, offset }) => {
      const kept = [...rows.values()].filter((file) => file.status === status)
      return { items: kept.slice(offset, offset + limit), total: kept.length }
    }),
    countByStorage: vi.fn(async () => ({})),
    resolve: vi.fn(async (id, patch) => {
      const row = rows.get(id)
      if (row?.status !== 'unidentified') return false
      rows.set(id, { ...row, status: patch.status, match: patch.match })
      return true
    }),
  }
  const catalog = {
    knows: vi.fn(async () => false),
    file: vi.fn(async (_placement: FilePlacement, _object: StoredObject) => ({ id: 'library-file' })),
  }
  const provider = {
    search: vi.fn(async () => search),
    details: vi.fn(
      async (_source: unknown, kind: string, id: number) =>
        ({
          kind,
          id,
          title: 'Title',
          releaseYear: '2023',
          rating: null,
          status: null,
          ids: { imdb: 'tt7160372' },
        }) as never,
    ),
    titleFacts: vi.fn(async () => ({ collectionId: null })),
    season: vi.fn(async () => ({ title: 'Season 1', overview: '', posterUrl: null, airDate: null, episodes: [] })),
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    unidentifiedFilesRepo: repo,
    libraryCatalog: catalog,
    mediaProvider: provider,
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://tmdb-proxy.example.test/3', providers: async () => ['tmdb'] },
    mediaKinds: testMediaKinds,
  } as unknown as Deps
  return { deps, rows, repo, catalog, provider }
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
    const listed = await listUnidentifiedFiles(deps, { page: { page: 1, pageSize: 20 } })
    expect(listed.items.map((file) => file.id)).toEqual(['file-1'])
    expect(listed.total).toBe(1)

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

  it('matches a file: it files the file in the library as the title', async () => {
    const { deps, rows, catalog } = fakeDeps([scanFile()])
    const matched = await matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 467244 }, 50)

    expect(matched).toMatchObject({ status: 'matched', match: { kind: 'movie', tmdbId: 467244 } })
    expect(catalog.file).toHaveBeenCalledWith(
      {
        collection: 'movies',
        items: [
          expect.objectContaining({
            key: movieKey(467244),
            externalIds: [{ provider: PROVIDERS.imdb, externalId: 'tt7160372' }],
          }),
        ],
      },
      {
        storageId: 'storage-1',
        key: 'Movies/Zone.of.Interest.2023.mkv',
        path: 'Movies/Zone.of.Interest.2023.mkv',
        name: 'Zone.of.Interest.2023.mkv',
        sizeBytes: 14_000,
      },
    )
    expect(rows.get('file-1')?.status).toBe('matched')
    await expect(matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 1 })).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })

  it('matches an episode under its series', async () => {
    const { deps, catalog } = fakeDeps([scanFile({ collectionType: 'tvshows', name: 'S01E03.mkv' })])
    await matchScanFile(deps, 'file-1', { kind: 'tv', tmdbId: 95396, seasonNumber: 1, episodeNumber: 3 })
    const [placement] = catalog.file.mock.calls[0] ?? []
    expect(placement?.collection).toBe('tvshows')
    expect(placement?.items.map((item) => item.key)).toEqual([
      seriesKey(95396),
      { type: 'Season', series: { provider: PROVIDERS.tmdbTv, externalId: '95396' }, seasonNumber: 1 },
      episodeKey(95396, 1, 3),
    ])
  })

  it('skips a file, and refuses a file that is missing or was resolved meanwhile', async () => {
    const { deps, rows, repo } = fakeDeps([scanFile()])
    expect(await skipScanFile(deps, 'file-1', 9)).toMatchObject({ status: 'skipped', updatedAt: 9 })
    expect(rows.get('file-1')?.status).toBe('skipped')
    await expect(skipScanFile(deps, 'missing')).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(scanFileCandidates(deps, 'file-1')).rejects.toBeInstanceOf(ResourceConflictError)

    rows.set('file-1', scanFile())
    vi.mocked(repo.resolve).mockResolvedValue(false)
    await expect(skipScanFile(deps, 'file-1')).rejects.toBeInstanceOf(ResourceConflictError)
    await expect(matchScanFile(deps, 'file-1', { kind: 'movie', tmdbId: 1 })).rejects.toBeInstanceOf(
      ResourceConflictError,
    )
  })
})
