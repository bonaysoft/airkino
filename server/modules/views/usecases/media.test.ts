import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { createMemorySiteSettings } from '@server/modules/platform'
import { metadataPreferences } from '@server/test-support/site-settings'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  discoverMedia,
  getMediaDetails,
  getMediaExtras,
  getPopularMedia,
  getTrendingMedia,
  listMediaGenres,
  listSeriesSeasons,
  searchMedia,
} from './media'

const cloudTarget = { baseUrl: 'https://metadata.airkino.test/v1/tmdb', language: 'zh-CN' }

function createDeps() {
  const mediaProvider = {
    search: vi.fn(async () => []),
    trending: vi.fn(async () => []),
    popular: vi.fn(async () => []),
    genres: vi.fn(async () => []),
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    userSettings: createMemoryUserSettings(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => cloudTarget.baseUrl, providers: async () => ['tmdb'] },
    mediaProvider,
  } as never as Deps
  return { deps, mediaProvider }
}

describe('media reads', () => {
  it('reads TMDB through the resolved source target in the requested language', async () => {
    const { deps, mediaProvider } = createDeps()

    await searchMedia(deps, 'Dune', 'zh-CN')
    await getTrendingMedia(deps, 'zh-CN')
    await getPopularMedia(deps, 'movie', 'zh-CN')
    await listMediaGenres(deps, 'tv', 'zh-CN')

    expect(mediaProvider.search).toHaveBeenCalledWith(cloudTarget, 'Dune')
    expect(mediaProvider.trending).toHaveBeenCalledWith(cloudTarget)
    expect(mediaProvider.popular).toHaveBeenCalledWith(cloudTarget, 'movie')
    expect(mediaProvider.genres).toHaveBeenCalledWith(cloudTarget, 'tv')
  })
})

describe('display language preference', () => {
  function withPreferences(language: 'zh-CN' | 'en-US' | 'original' | null, localizedArtwork = true) {
    const item = { id: 1, kind: 'movie', title: '千与千寻', originalTitle: '千と千尋の神隠し' }
    const mediaProvider = {
      search: vi.fn(async () => [item]),
      trending: vi.fn(async () => [item]),
      popular: vi.fn(async () => [item]),
      discover: vi.fn(async () => ({ results: [item], page: 1, totalPages: 1, totalResults: 1 })),
      details: vi.fn(async (source: { language: string; originalLanguage?: boolean }) => ({
        ...item,
        title: source.originalLanguage ? '千と千尋の神隠し' : 'Spirited Away',
        overview: source.originalLanguage ? '日本語のあらすじ' : 'English overview',
        language: 'JA',
        genres: [],
        logoUrl: null,
        ids: { tmdb: '1', imdb: null, tvdb: null },
      })),
      titleExtras: vi.fn(async () => ({
        facts: {
          kind: 'movie' as const,
          id: 1,
          title: 'Spirited Away',
          originalTitle: '千と千尋の神隠し',
          language: 'JA',
          originalLanguageCode: 'ja',
          genres: [],
          ids: { tmdb: '1', imdb: null, tvdb: null },
          collectionId: null,
          directorId: null,
          logoUrl: null,
          hasPreferredLogo: false,
        },
        collection: { id: 10, name: 'Ghibli', parts: [item] },
        directorFilms: [item],
        logoUrl: null,
      })),
      seasons: vi.fn(async () => [{ id: 10, seasonNumber: 1, title: 'Season 1' }]),
    }
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataCloud: { baseUrl: () => cloudTarget.baseUrl, providers: async () => ['tmdb'] },
      metadataSettingsRepo: { listAddons: async () => [] },
      siteSettings: createMemorySiteSettings({
        metadata_preferences: metadataPreferences({ language, localizedArtwork }),
      }),
      userSettings: createMemoryUserSettings(),
      mediaProvider,
    } as never as Deps
    return { deps, mediaProvider }
  }

  it("the admin's language decides over the reader's, and artwork follows the preference", async () => {
    const { deps, mediaProvider } = withPreferences('en-US', false)
    await searchMedia(deps, 'x', 'zh-CN')
    expect(mediaProvider.search).toHaveBeenCalledWith(
      { baseUrl: cloudTarget.baseUrl, language: 'en-US', localizedArtwork: false },
      'x',
    )
    await expect(getMediaDetails(deps, 'movie', 1, 'US', 'zh-CN')).resolves.toMatchObject({
      title: 'Spirited Away',
      overview: 'English overview',
    })
  })

  it('shows each title in its original language in one details read', async () => {
    const { deps, mediaProvider } = withPreferences('original')
    await expect(searchMedia(deps, 'x', 'zh-CN')).resolves.toMatchObject([{ title: '千と千尋の神隠し' }])
    await expect(getTrendingMedia(deps)).resolves.toMatchObject([{ title: '千と千尋の神隠し' }])
    await expect(getPopularMedia(deps, 'movie')).resolves.toMatchObject([{ title: '千と千尋の神隠し' }])
    await expect(discoverMedia(deps, { kind: 'movie', page: 1 } as never)).resolves.toMatchObject({
      results: [{ title: '千と千尋の神隠し' }],
    })
    await expect(getMediaDetails(deps, 'movie', 1, 'US')).resolves.toMatchObject({
      title: '千と千尋の神隠し',
      overview: '日本語のあらすじ',
    })
    expect(mediaProvider.details).toHaveBeenCalledTimes(1)
    expect(mediaProvider.details).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: 'en-US', originalLanguage: true }),
      'movie',
      1,
      'US',
    )
    // Extras also display collection parts and director films in their original titles.
    await expect(getMediaExtras(deps, 'movie', 1)).resolves.toMatchObject({
      collection: { name: 'Ghibli', parts: [{ title: '千と千尋の神隠し' }] },
      directorFilms: [{ title: '千と千尋の神隠し' }],
      externalRatings: [],
    })
    // Seasons list reads only the seasons endpoint, never details.
    mediaProvider.details.mockClear()
    await expect(listSeriesSeasons(deps, 99)).resolves.toMatchObject([{ seasonNumber: 1 }])
    expect(mediaProvider.seasons).toHaveBeenCalledTimes(1)
    expect(mediaProvider.details).not.toHaveBeenCalled()
  })
})
