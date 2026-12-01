import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { getPopularMedia, getTrendingMedia, listMediaGenres, searchMedia } from './media'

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
