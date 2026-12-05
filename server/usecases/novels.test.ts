import type { NovelPlatform, NovelSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { browseNovels, getNovel, getNovelChart, listNovelChapters, listNovelGenres, searchNovels } from './novels'
import { NovelProviderError } from './ports'

const item = (platform: NovelPlatform, id: string): NovelSearchItem => ({
  mediaKey: `${platform}:novel:${id}`,
  platform,
  id,
  title: `${platform} ${id}`,
  author: '',
  coverUrl: null,
  synopsis: '',
  tags: [],
  status: null,
  words: null,
  url: '',
})

function fixture() {
  const chapter = vi.fn(async () => [])
  const browse = vi.fn(async () => ({ items: [item('qidian', '1')], page: 1, totalPages: 1 }))
  const chart = vi.fn(async () => [item('qidian', '1')])
  const providers = vi.fn(async () => ['qidian', 'jjwxc', 'daosearch'])
  const novel = vi.fn(async () => ({
    ...item('qidian', '1'),
    status: 'finished' as const,
    chapterCount: 1,
    updatedAt: null,
    latestChapter: null,
  }))
  const search = vi.fn(async () => [item('qidian', '1')])
  const genres = vi.fn(async () => [
    { zh: '玄幻', en: 'Fantasy' },
    { zh: '玄幻', en: 'Fantasy' },
    { zh: '', en: null },
  ])
  const catalogue = { browse, chart, genres, novel, search }
  const records: { id: 'daosearch'; enabled: boolean; apiKey: string | null; updatedAt: string }[] = []
  const deps = {
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers,
    },
    metadataSettingsRepo: { listAddons: async () => records },
    novelProvider: { chapters: chapter },
    novelCatalogue: catalogue,
  } as unknown as Deps
  function configure(enabled: boolean, apiKey: string | null = null) {
    records[0] = { id: 'daosearch', enabled, apiKey, updatedAt: '' }
  }
  return { deps, catalogue, chapter, configure, providers }
}

describe('novels', () => {
  it('requires opt-in and lets a saved key override proxy access [spec: novels/daosearch-access]', async () => {
    const { deps, catalogue, configure, chapter, providers } = fixture()
    const query = { platform: 'qidian' as const, genre: '玄幻' }
    await expect(browseNovels(deps, query)).resolves.toBeNull()
    await expect(getNovelChart(deps, 'qidian-monthly-tickets')).rejects.toMatchObject({ status: 503 })
    expect(catalogue.chart).not.toHaveBeenCalled()
    configure(true)
    await expect(browseNovels(deps, query, 'en-US')).resolves.toMatchObject({ page: 1 })
    expect(catalogue.browse).toHaveBeenLastCalledWith(
      query,
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      'en-US',
    )
    await expect(listNovelGenres(deps, 'qidian')).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(getNovel(deps, 'qidian:novel:1', 'en-US')).resolves.toMatchObject({ chapterCount: 1 })
    expect(catalogue.novel).toHaveBeenCalledWith(
      'qidian',
      '1',
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      'en-US',
    )
    configure(true, 'project-test-key')
    providers.mockClear()
    await getNovelChart(deps, 'jjwxc-all-time', 'en-US')
    expect(providers).not.toHaveBeenCalled()
    expect(catalogue.chart).toHaveBeenCalledWith(
      'jjwxc',
      'totalscore',
      { baseUrl: 'https://daosearch.io/api/v1', apiKey: 'project-test-key' },
      'en-US',
    )
    configure(true)
    await browseNovels(deps, query)
    expect(catalogue.browse).toHaveBeenLastCalledWith(
      query,
      { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null },
      undefined,
    )
    providers.mockResolvedValue(['qidian', 'jjwxc'])
    await expect(listNovelGenres(deps, 'qidian')).resolves.toBeNull()
    await listNovelChapters(deps, 'jjwxc:novel:4472787')
    expect(chapter).toHaveBeenCalledWith('https://airmeta.test/v1/jjwxc', 'jjwxc', '4472787')
    configure(false, 'project-test-key')
    await expect(searchNovels(deps, '玄幻')).rejects.toMatchObject({ status: 503 })
  })

  it('uses only DaoSearch for novel search and detail [spec: novels/search]', async () => {
    const { deps, catalogue, configure, chapter } = fixture()
    configure(true)
    await expect(searchNovels(deps, '玄幻')).resolves.toEqual([item('qidian', '1')])
    catalogue.search.mockResolvedValueOnce([])
    await expect(searchNovels(deps, '玄幻')).resolves.toEqual([])
    const unavailable = new NovelProviderError('DaoSearch unavailable', 502)
    catalogue.search.mockRejectedValueOnce(unavailable)
    await expect(searchNovels(deps, '玄幻')).rejects.toBe(unavailable)
    catalogue.novel.mockRejectedValueOnce(unavailable)
    await expect(getNovel(deps, 'qidian:novel:1')).rejects.toBe(unavailable)
    await expect(getNovel(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: 404 })
    expect(chapter).not.toHaveBeenCalled()
  })
})
