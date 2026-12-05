import type { MediaSearchItem } from '@shared/types'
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

it('enriches every first-page row with its availability and preserves the first-page count', async () => {
  const titles = Array.from({ length: 6 }, (_, index) => ({ ...movie, id: index + 1 }))
  const mediaSource = vi.fn(async (_kind: string) => null)
  const media = vi.fn(async () => ({ results: titles }))
  const countSeriesEpisodes = vi.fn(async () => [])
  const catalog = { managed: async () => false, search: vi.fn(async () => []) }
  const deps = {
    metadataCloud: { baseUrl: (provider: string) => `https://airmeta.test/${provider}`, providers: async () => [] },
    metadataSettingsRepo: {
      getPreferences: async () => null,
      getMemberLanguage: async () => null,
      listAddons: async () => [{ id: 'daosearch', enabled: true, apiKey: 'configured' }],
    },
    novelCatalogue: catalog,
    mediaSourcesRepo: { findEnabled: mediaSource },
    mediaProvider: { searchPage: media, searchPeople: async () => [] },
    musicProvider: {
      search: async () => ({ results: [] }),
      searchArtists: async () => [],
      searchSongs: async () => [],
    },
    bookProvider: { search: async () => ({ results: [] }) },
    mediaFilesRepo: { listByTitles: async () => [], countSeriesEpisodes },
    downloadsRepo: { listForMedia: async () => [] },
    requestsRepo: { listForRequester: async () => [], listByDownloads: async () => [] },
    storagesRepo: { listEnabled: async () => [] },
  } as unknown as Deps

  const { signal } = new AbortController()
  const searches = startGlobalSearch(deps, { q: 'dune', scope: 'all', language: 'en-US' }, viewer, links, { signal })
  expect(await Promise.all(searches.map(({ answer }) => answer))).toMatchObject([
    { group: 'media', count: 6, items: titles.map((item) => ({ ...item, held: false })) },
    { group: 'people' },
    { group: 'music' },
    { group: 'artists' },
    { group: 'songs' },
    { group: 'books' },
    { group: 'novels' },
  ])
  expect(mediaSource.mock.calls.filter(([kind]) => kind === 'tmdb')).toHaveLength(1)
  expect(catalog.search).toHaveBeenCalledWith('dune', 'configured', 'en-US', { signal })

  const picking = startGlobalSearch(deps, { q: 'dune', scope: 'pick' }, viewer, links)
  expect(await Promise.all(picking.map(({ answer }) => answer))).toEqual([
    { group: 'media', count: 6, items: titles },
    { group: 'music', count: 0, items: [] },
    { group: 'songs', count: 0, items: [] },
    { group: 'books', count: 0, items: [] },
  ])

  media.mockResolvedValueOnce({ results: [] })
  const scoped = startGlobalSearch(deps, { q: 'nothing', scope: 'media' }, viewer, links)
  expect(await Promise.all(scoped.map(({ answer }) => answer))).toEqual([{ group: 'media', count: 0, items: [] }])
  expect(countSeriesEpisodes).toHaveBeenCalledTimes(1)
})
