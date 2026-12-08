import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import type { MediaSearchItem } from '@shared/types/metadata'
import { expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { startGlobalSearch } from './global-search'

const viewer = { userId: 'member', isAdmin: false }
const links = { mediaFileStream: vi.fn(), downloadFiles: vi.fn(), downloadFileStream: vi.fn() }
const movie: MediaSearchItem = {
  id: 1,
  kind: 'movie',
  title: 'Dune',
  originalTitle: 'Dune',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseYear: '2021',
  rating: null,
  genres: [],
}

it('enriches only preview rows with availability in the all stream and preserves the first-page count', async () => {
  const titles = Array.from({ length: 6 }, (_, index) => ({ ...movie, id: index + 1 }))
  const mediaSource = vi.fn(async (_kind: string) => null)
  const media = vi.fn(async () => ({ results: titles }))
  const countSeriesEpisodes = vi.fn(async () => [])
  const multiSearch = vi.fn(async () => ({
    albums: { items: [], degraded: false },
    artists: { items: [], degraded: false },
    songs: { items: [], degraded: false },
    books: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, degraded: false },
    degraded: false,
  }))
  const musicAlbums = vi.fn(async () => ({ results: [], page: 1, totalResults: 0, totalPages: 0 }))
  const musicArtists = vi.fn(async () => ({ items: [] }))
  const musicSongs = vi.fn(async () => ({ items: [] }))
  const booksRead = vi.fn(async () => ({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } }))
  const deps = {
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/${provider}`,
      providers: async () => ['tmdb'],
    },
    metadataSettingsRepo: { listAddons: async () => [] },
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: mediaSource },
    mediaProvider: { searchPage: media, searchPeople: async () => [] },
    composedMusicSearch: {
      albums: musicAlbums,
      artists: musicArtists,
      songs: musicSongs,
    },
    composedMultiSearch: {
      search: multiSearch,
    },
    composedBooks: {
      read: booksRead,
    },
    mediaFilesRepo: { listByTitles: async () => [], countSeriesEpisodes },
    downloadsRepo: { listForMedia: async () => [] },
    requestsRepo: { listForItems: async () => [], listByDownloads: async () => [] },
    storagesRepo: { listEnabled: async () => [] },
  } as unknown as Deps

  const { signal } = new AbortController()
  const searches = startGlobalSearch(deps, { q: 'dune', scope: 'all', language: 'en-US' }, viewer, links, { signal })
  expect(await Promise.all(searches.map(({ answer }) => answer))).toMatchObject([
    { group: 'media', count: 6, items: titles.map((item, index) => (index < 4 ? { ...item, held: false } : item)) },
    { group: 'people' },
    { group: 'music' },
    { group: 'artists' },
    { group: 'songs' },
    { group: 'books' },
  ])
  const rows = await searches[0].answer
  expect(rows.items.slice(4).every((item) => !('held' in item))).toBe(true)
  expect(mediaSource.mock.calls.filter(([kind]) => kind === 'tmdb')).toHaveLength(1)
  expect(multiSearch).toHaveBeenCalledTimes(1)
  expect(multiSearch).toHaveBeenCalledWith(
    { q: 'dune', pageSize: 20, language: 'en-US', exclude: ['douban'] },
    { signal },
  )
  expect(musicAlbums).not.toHaveBeenCalled()
  expect(musicArtists).not.toHaveBeenCalled()
  expect(musicSongs).not.toHaveBeenCalled()
  expect(booksRead).not.toHaveBeenCalled()

  multiSearch.mockResolvedValueOnce({
    albums: { items: [], degraded: false },
    artists: { items: [], degraded: false },
    songs: { items: [], degraded: false },
    books: { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, degraded: true },
    degraded: true,
  })
  const picking = startGlobalSearch(deps, { q: 'dune', scope: 'pick' }, viewer, links)
  expect(await Promise.all(picking.map(({ answer }) => answer))).toEqual([
    { group: 'media', count: 6, items: titles },
    { group: 'music', count: 0, items: [], degraded: false },
    { group: 'songs', count: 0, items: [], degraded: false },
    { group: 'books', count: 0, items: [], degraded: true },
  ])
  expect(multiSearch).toHaveBeenCalledTimes(2)

  media.mockResolvedValueOnce({ results: [] })
  const scoped = startGlobalSearch(deps, { q: 'nothing', scope: 'media' }, viewer, links)
  expect(await Promise.all(scoped.map(({ answer }) => answer))).toEqual([{ group: 'media', count: 0, items: [] }])
  expect(countSeriesEpisodes).toHaveBeenCalledTimes(1)

  for (const scope of ['music', 'artists', 'songs', 'books'] as const) {
    const single = startGlobalSearch(deps, { q: 'dune', scope }, viewer, links)
    expect(await Promise.all(single.map(({ answer }) => answer))).toMatchObject([{ group: scope, count: 0, items: [] }])
  }
  expect(multiSearch).toHaveBeenCalledTimes(2)
  expect(musicAlbums).toHaveBeenCalledTimes(1)
  expect(musicAlbums).toHaveBeenCalledWith({ q: 'dune', page: 1, pageSize: 20, releaseType: 'album' }, undefined)
  expect(musicArtists).toHaveBeenCalledTimes(1)
  expect(musicSongs).toHaveBeenCalledTimes(1)
  expect(booksRead).toHaveBeenCalledTimes(1)
})
