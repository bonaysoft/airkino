import { ResourceNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import type { CatalogEntry } from '@server/modules/library'
import type { TmdbCollection } from '@server/modules/metadata/ports'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MediaSearchItem } from '@shared/types/metadata'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CollectionRecord } from '../ports'
import { getCollection, getTmdbCollection, listCollections, reconcileCollections } from './collections'
import type { ShelfDeps as Deps } from './deps'

afterEach(() => vi.useRealTimers())

function entry(overrides: Partial<CatalogEntry> & Pick<CatalogEntry, 'tmdbId' | 'title'>): CatalogEntry {
  return {
    itemId: `item-${overrides.tmdbId}`,
    type: 'Movie',
    episodeTitle: null,
    seasonNumber: null,
    episodeNumber: null,
    year: 2021,
    overview: null,
    rating: 7.84,
    posterPath: `/p${overrides.tmdbId}.jpg`,
    backdropPath: null,
    runtimeTicks: null,
    ...overrides,
  }
}

function list(overrides: Partial<CollectionRecord>): CollectionRecord {
  return {
    id: 'boxset',
    name: '沙丘（系列）',
    overview: 'Paul Atreides…',
    source: 'tmdb',
    tmdbCollectionId: 726871,
    posterPath: '/dune.jpg',
    backdropPath: '/dune-bd.jpg',
    ...overrides,
  }
}

function media(id: number, title: string): MediaSearchItem {
  return {
    id,
    kind: 'movie',
    title,
    originalTitle: title,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: null,
    rating: null,
    genres: [],
  }
}

const DUNE: TmdbCollection = {
  id: 726871,
  name: '沙丘（系列）',
  overview: '沙丘系列',
  posterUrl: 'https://image.tmdb.org/t/p/w342/dune.jpg',
  backdropUrl: 'https://image.tmdb.org/t/p/original/dune-bd.jpg',
  parts: [
    { media: media(438631, '沙丘'), releaseDate: '2021-09-15' },
    { media: media(693134, '沙丘2'), releaseDate: '2024-02-27' },
    { media: media(1170608, '沙丘3'), releaseDate: '2026-12-18' },
  ],
}

function depsWith(input: {
  lists?: Array<CollectionRecord & { itemCount: number; firstEntries: CatalogEntry[] }>
  stored?: (CollectionRecord & { entries: CatalogEntry[] }) | null
  byTmdb?: CollectionRecord | null
  tmdb?: TmdbCollection | null
  held?: number[]
  tmdbConfigured?: boolean
}) {
  const collection = vi.fn(async () => (input.tmdb === undefined ? DUNE : input.tmdb))
  const reconcile = vi.fn(async () => true)
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    collectionsRepo: {
      list: async () => input.lists ?? [],
      firstEntries: async (ids: readonly string[]) =>
        new Map(ids.map((id) => [id, input.lists?.find((list) => list.id === id)?.firstEntries ?? []])),
      get: async () => input.stored ?? null,
      findByTmdbCollection: async () => input.byTmdb ?? null,
    },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: {
      baseUrl: () => (input.tmdbConfigured === false ? null : 'https://cloud.app.test/tmdb/3'),
      providers: async () => ['tmdb'],
    },
    mediaProvider: { collection },
    mediaFilesRepo: {
      listByTitles: async (_type: string, ids: readonly number[]) =>
        (input.held ?? []).filter((id) => ids.includes(id)).map((tmdbId) => ({ tmdbId })),
    },
    collectionsRebuild: { reconcile },
  }
  return { deps: deps as never as Deps, collection, reconcile }
}

describe('collections', () => {
  it('lists the collections that hold titles, named without the series word', async () => {
    const { deps } = depsWith({
      lists: [
        {
          ...list({}),
          itemCount: 2,
          firstEntries: [entry({ tmdbId: 438631, title: '沙丘' }), entry({ tmdbId: 1, title: 'x', posterPath: null })],
        },
        {
          ...list({ id: 'smart-top-rated', name: '高分精选 (≥ 8)', source: 'smart', tmdbCollectionId: null }),
          itemCount: 1,
          firstEntries: [entry({ tmdbId: 550, title: 'Fight Club' })],
        },
        { ...list({ id: 'empty', source: 'manual', tmdbCollectionId: null }), itemCount: 0, firstEntries: [] },
        {
          ...list({ id: 'smart-genre-x', name: 'Genre', source: 'smart', tmdbCollectionId: null }),
          itemCount: 1,
          firstEntries: [],
        },
        {
          ...list({ id: 'mine', name: 'Mine', source: 'whatever', tmdbCollectionId: null }),
          itemCount: 1,
          firstEntries: [],
        },
      ],
    })

    expect((await listCollections(deps, { limit: 20, offset: 0 })).items).toEqual([
      {
        id: 'smart-top-rated',
        name: '高分精选 (≥ 8)',
        source: 'smart',
        tmdbCollectionId: null,
        itemCount: 1,
        posterUrl: 'https://image.tmdb.org/t/p/w342/dune.jpg',
        posters: ['https://image.tmdb.org/t/p/w185/p550.jpg'],
      },
      expect.objectContaining({ id: 'smart-genre-x', posters: [] }),
      {
        id: 'boxset',
        name: '沙丘',
        source: 'tmdb',
        tmdbCollectionId: 726871,
        itemCount: 2,
        posterUrl: 'https://image.tmdb.org/t/p/w342/dune.jpg',
        posters: ['https://image.tmdb.org/t/p/w185/p438631.jpg'],
      },
      expect.objectContaining({ id: 'mine', source: 'manual' }),
    ])
    const second = await listCollections(deps, { limit: 2, offset: 2 })
    expect(second.total).toBe(4)
    expect(second.items.map((item) => item.id)).toEqual(['boxset', 'mine'])
  })

  it('lists every part of a film series in order with what the library holds [spec: collections/parts-in-order]', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-02T12:00:00Z') })
    const { deps, collection } = depsWith({ byTmdb: list({}), held: [438631] })

    const details = await getTmdbCollection(deps, 726871, 'zh-CN')

    expect(collection).toHaveBeenCalledWith(expect.objectContaining({ language: 'zh-CN' }), 726871)
    expect(details).toMatchObject({ id: 'boxset', name: '沙丘', source: 'tmdb', overview: '沙丘系列' })
    expect(details.parts.map((part) => [part.media.id, part.state])).toEqual([
      [438631, 'library'],
      [693134, 'missing'],
      [1170608, 'unreleased'],
    ])
  })

  it('reads a series the library keeps no BoxSet for, and says when TMDB knows none', async () => {
    const { deps } = depsWith({ byTmdb: null })
    expect((await getTmdbCollection(deps, 726871)).id).toBeNull()

    await expect(getTmdbCollection(depsWith({ tmdb: null }).deps, 1)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(getTmdbCollection(depsWith({ tmdbConfigured: false }).deps, 1)).rejects.toThrow(
      'The proxy TMDB source is not available.',
    )
  })

  it('reads a BoxSet of a TMDB series from TMDB, and from the library without TMDB', async () => {
    const stored = {
      ...list({}),
      entries: [
        entry({ tmdbId: 438631, title: '沙丘', year: null, rating: null }),
        entry({ tmdbId: null, title: 'Unknown' }),
        entry({ tmdbId: 1, title: 'Episode', type: 'Episode' }),
      ],
    }
    expect((await getCollection(depsWith({ stored }).deps, 'boxset')).parts).toHaveLength(3)

    const offline = await getCollection(depsWith({ stored, tmdbConfigured: false }).deps, 'boxset')
    expect(offline).toMatchObject({
      id: 'boxset',
      name: '沙丘',
      backdropUrl: 'https://image.tmdb.org/t/p/original/dune-bd.jpg',
    })
    expect(offline.parts).toEqual([
      {
        media: expect.objectContaining({ id: 438631, kind: 'movie', releaseYear: null, rating: null }),
        releaseDate: null,
        state: 'library',
      },
    ])

    expect((await getCollection(depsWith({ stored, tmdb: null }).deps, 'boxset')).parts).toHaveLength(1)
  })

  it('returns the empty built-in Top rated collection before it is stored', async () => {
    await expect(getCollection(depsWith({ stored: null }).deps, 'smart-top-rated')).resolves.toEqual({
      id: 'smart-top-rated',
      name: 'Top rated',
      source: 'smart',
      tmdbCollectionId: null,
      overview: null,
      posterUrl: null,
      backdropUrl: null,
      parts: [],
    })
  })

  it('lists a smart collection in its own order, all in the library', async () => {
    const stored = {
      ...list({ id: 'smart-top-rated', source: 'smart', tmdbCollectionId: null, name: 'Top rated' }),
      entries: [
        entry({ tmdbId: 1399, title: 'Game of Thrones', type: 'Series' }),
        entry({ tmdbId: 550, title: 'Fight Club' }),
      ],
    }
    const details = await getCollection(depsWith({ stored }).deps, 'smart-top-rated')
    expect(details.parts.map((part) => [part.media.kind, part.media.id, part.media.rating])).toEqual([
      ['tv', 1399, 7.8],
      ['movie', 550, 7.8],
    ])
    await expect(getCollection(depsWith({ stored: null }).deps, 'gone')).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('rebuilds the collections with TMDB when it is configured, and without it otherwise', async () => {
    const configured = depsWith({})
    await reconcileCollections(configured.deps, { onlyWhenChanged: true })
    expect(configured.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://cloud.app.test/tmdb/3' }),
      {
        onlyWhenChanged: true,
      },
    )

    const offline = depsWith({ tmdbConfigured: false })
    await reconcileCollections(offline.deps, { onlyWhenChanged: false })
    expect(offline.reconcile).toHaveBeenCalledWith(null, { onlyWhenChanged: false })

    const broken = depsWith({})
    ;(broken.deps as unknown as { mediaSourcesRepo: unknown }).mediaSourcesRepo = {
      findEnabled: async () => {
        throw new Error('D1 is down')
      },
    }
    await expect(reconcileCollections(broken.deps, { onlyWhenChanged: false })).rejects.toThrow('D1 is down')
  })
})
