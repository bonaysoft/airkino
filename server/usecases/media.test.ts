import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  discoverMedia,
  getMediaDetails,
  getPopularMedia,
  getTrendingMedia,
  listMediaGenres,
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
      details: vi.fn(async (source: { language: string }) => ({
        ...item,
        title: source.language === 'ja' ? '千と千尋の神隠し' : 'Spirited Away',
        overview: source.language === 'ja' ? '日本語のあらすじ' : 'English overview',
        language: 'JA',
        genres: [],
        logoUrl: null,
        ids: { tmdb: '1', imdb: null, tvdb: null },
      })),
    }
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataCloud: { baseUrl: () => cloudTarget.baseUrl, providers: async () => ['tmdb'] },
      metadataSettingsRepo: {
        getPreferences: async () => ({ language, localizedArtwork, refreshInterval: 'weekly' }),
        listAddons: async () => [],
      },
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

  it('shows each title in its original language', async () => {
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
    expect(mediaProvider.details).toHaveBeenLastCalledWith(
      expect.objectContaining({ language: 'ja', originalLanguage: true }),
      'movie',
      1,
      'US',
    )
    // When the reread fails, the first read stays, under its original title.
    mediaProvider.details.mockImplementationOnce(mediaProvider.details.getMockImplementation() as never)
    mediaProvider.details.mockRejectedValueOnce(new Error('no ja'))
    await expect(getMediaDetails(deps, 'movie', 1, 'US')).resolves.toMatchObject({
      title: '千と千尋の神隠し',
      overview: 'English overview',
    })
  })

  it('keeps the first read for a title whose original language is the fallback one', async () => {
    const { deps, mediaProvider } = withPreferences('original')
    mediaProvider.details.mockImplementation((async () => ({
      id: 2,
      kind: 'movie',
      title: 'Dune',
      originalTitle: 'Dune',
      language: 'EN',
      genres: [],
      logoUrl: null,
      ids: { tmdb: '2', imdb: null, tvdb: null },
    })) as never)
    await getMediaDetails(deps, 'movie', 2, 'US')
    expect(mediaProvider.details).toHaveBeenCalledTimes(1)
  })
})
