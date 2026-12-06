import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it } from 'vitest'
import type { Deps } from './deps'
import { listLibraryTitles } from './library-titles'
import type { IndexedTitle } from './ports'
import { memoryTitleSummaries } from './testing/title-summaries'

function title(overrides: Partial<IndexedTitle> & Pick<IndexedTitle, 'tmdbId'>): IndexedTitle {
  return { mediaType: 'movie', addedAt: 0, catalog: null, ...overrides }
}

function catalog(name: string, genres: string[], extra: Partial<NonNullable<IndexedTitle['catalog']>> = {}) {
  return {
    title: name,
    originalTitle: null,
    overview: null,
    year: null,
    rating: null,
    genres,
    posterPath: null,
    backdropPath: null,
    ...extra,
  }
}

function deps(titles: IndexedTitle[]): Deps {
  return {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaFilesRepo: { listTitles: async () => titles },
  } as unknown as Deps
}

describe('library titles', () => {
  const titles = [
    title({
      tmdbId: 550,
      addedAt: 20,
      catalog: catalog('Fight Club', ['Drama'], {
        originalTitle: 'Fight Club',
        overview: 'An insomniac.',
        year: 1999,
        rating: 8.438,
        posterPath: '/fc.jpg',
        backdropPath: 'https://images.example/fc-backdrop.jpg',
      }),
    }),
    title({
      tmdbId: 1429,
      mediaType: 'series',
      addedAt: 30,
      catalog: catalog('Attack on Titan', ['Animation', 'Action']),
    }),
    title({
      tmdbId: 1399,
      mediaType: 'series',
      addedAt: 10,
      catalog: catalog('Game of Thrones', ['Drama'], { posterPath: 'got.jpg' }),
    }),
    title({ tmdbId: 603, addedAt: 5 }),
  ]

  it('lists the drive newest first, with the catalog details as posters read them', async () => {
    const result = await listLibraryTitles(deps(titles), { kind: 'all', sort: 'added' })
    expect(result.items.map((item) => item.mediaKey)).toEqual([
      'tmdb:tv:1429',
      'tmdb:movie:550',
      'tmdb:tv:1399',
      'tmdb:movie:603',
    ])
    expect(result.items[1]).toEqual({
      mediaKey: 'tmdb:movie:550',
      kind: 'movie',
      id: 550,
      addedAt: new Date(20).toISOString(),
      anime: false,
      media: {
        id: 550,
        kind: 'movie',
        title: 'Fight Club',
        originalTitle: 'Fight Club',
        overview: 'An insomniac.',
        posterUrl: 'https://image.tmdb.org/t/p/w342/fc.jpg',
        backdropUrl: 'https://images.example/fc-backdrop.jpg',
        releaseYear: '1999',
        rating: 8.4,
        genres: ['Drama'],
      },
    })
    expect(result.items[0]).toMatchObject({
      anime: true,
      media: { originalTitle: 'Attack on Titan', overview: '', posterUrl: null, releaseYear: null, rating: null },
    })
    expect(result.items[2]?.media?.posterUrl).toBe('https://image.tmdb.org/t/p/w342/got.jpg')
    expect(result.items[3]).toMatchObject({ kind: 'movie', media: null, anime: false })
    expect(result.genres).toEqual(['Action', 'Animation', 'Drama'])
  })

  it('fills a missing indexed title from the persisted summary', async () => {
    const titleSummariesRepo = memoryTitleSummaries()
    await titleSummariesRepo.save([
      {
        mediaKey: 'tmdb:movie:603',
        language: 'en-US',
        isArtworkLocalized: true,
        readAt: Date.now(),
        retryAt: 0,
        summary: {
          id: 603,
          kind: 'movie',
          title: 'The Matrix',
          originalTitle: 'The Matrix',
          overview: '',
          posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
          backdropUrl: null,
          releaseYear: '1999',
          rating: null,
          genres: [],
        },
      },
    ])
    const dependencies = {
      ...deps(titles),
      titleSummariesRepo,
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    } as unknown as Deps
    const page = await listLibraryTitles(dependencies, { kind: 'all', sort: 'added' }, { userId: 'member' })
    expect(page.items[3].media?.title).toBe('The Matrix')
    expect(page.items[1].media?.title).toBe('Fight Club')
  })

  it('filters by kind and genre, and orders by title', async () => {
    const series = await listLibraryTitles(deps(titles), { kind: 'tv', sort: 'title' })
    expect(series.items.map((item) => item.mediaKey)).toEqual(['tmdb:tv:1399'])
    expect(series.genres).toEqual(['Drama'])
    const drama = await listLibraryTitles(deps(titles), { kind: 'all', genre: 'Drama', sort: 'title' })
    expect(drama.items.map((item) => item.mediaKey)).toEqual(['tmdb:movie:550', 'tmdb:tv:1399'])
    const anime = await listLibraryTitles(deps(titles), { kind: 'anime', sort: 'rating' })
    expect(anime.items.map((item) => item.mediaKey)).toEqual(['tmdb:tv:1429'])
  })
})
