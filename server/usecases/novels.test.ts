import type { NovelPlatform, NovelSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { browseNovels, getNovel, getNovelChart, listNovelChapters, listNovelGenres, searchNovels } from './novels'
import { NovelProviderError } from './ports'

const BASE_URL = 'https://airmeta.test/v1/novels'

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
  const providers = vi.fn<() => Promise<string[]>>(async () => ['novels'])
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
  const deps = {
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers,
    },
    novelProvider: { chapters: chapter },
    novelCatalogue: catalogue,
  } as unknown as Deps
  return { deps, catalogue, chapter, providers }
}

describe('novels', () => {
  it('uses its AirMeta connection without provider settings [spec: novels/airmeta-access]', async () => {
    const { deps, catalogue, chapter, providers } = fixture()
    const query = { platform: 'qidian' as const, genre: '玄幻' }
    await expect(browseNovels(deps, query, 'en-US')).resolves.toMatchObject({ page: 1 })
    expect(catalogue.browse).toHaveBeenCalledWith(query, BASE_URL, 'en-US')
    await expect(listNovelGenres(deps, 'qidian')).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(getNovel(deps, 'qidian:novel:1', 'en-US')).resolves.toMatchObject({ chapterCount: 1 })
    expect(catalogue.novel).toHaveBeenCalledWith('qidian', '1', BASE_URL, 'en-US')
    await getNovelChart(deps, 'jjwxc-all-time', 'en-US')
    expect(catalogue.chart).toHaveBeenCalledWith('jjwxc', 'alltime', BASE_URL, 'en-US')
    await listNovelChapters(deps, 'jjwxc:novel:4472787')
    expect(chapter).toHaveBeenCalledWith(BASE_URL, 'jjwxc', '4472787')

    providers.mockResolvedValue(['qidian', 'jjwxc', 'daosearch'])
    await expect(browseNovels(deps, query)).resolves.toBeNull()
    await expect(listNovelGenres(deps, 'qidian')).resolves.toBeNull()
    await expect(getNovelChart(deps, 'qidian-monthly-tickets')).rejects.toMatchObject({ status: 503 })
    await expect(listNovelChapters(deps, 'jjwxc:novel:4472787')).rejects.toMatchObject({ status: 503 })
    await expect(searchNovels(deps, '玄幻')).rejects.toMatchObject({ status: 503 })
    expect(catalogue.browse).toHaveBeenCalledTimes(1)
    expect(chapter).toHaveBeenCalledTimes(1)
  })

  it('uses only AirMeta for novel search and detail [spec: novels/search]', async () => {
    const { deps, catalogue, chapter } = fixture()
    await expect(searchNovels(deps, '玄幻')).resolves.toEqual([item('qidian', '1')])
    catalogue.search.mockResolvedValueOnce([])
    await expect(searchNovels(deps, '玄幻')).resolves.toEqual([])
    const unavailable = new NovelProviderError('AirMeta unavailable', 502)
    catalogue.search.mockRejectedValueOnce(unavailable)
    await expect(searchNovels(deps, '玄幻')).rejects.toBe(unavailable)
    catalogue.novel.mockRejectedValueOnce(unavailable)
    await expect(getNovel(deps, 'qidian:novel:1')).rejects.toBe(unavailable)
    await expect(getNovel(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: 404 })
    expect(chapter).not.toHaveBeenCalled()
  })
})
