import type { NovelPlatform, NovelSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { browseNovels, getNovel, listNovelChapters, listNovelGenres, searchNovels } from './novels'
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

function createDeps(listed: string[], search?: (platform: NovelPlatform) => Promise<NovelSearchItem[]>) {
  const novelProvider = {
    novel: vi.fn(async (_baseUrl: string, platform: NovelPlatform, id: string) => item(platform, id)),
    chapters: vi.fn(async () => []),
    search: vi.fn(async (_baseUrl: string, platform: NovelPlatform) => (search ? search(platform) : [])),
  }
  const deps = {
    metadataCloud: {
      baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
      providers: async () => listed,
    },
    metadataSettingsRepo: { listAddons: async () => [] },
    novelProvider,
  } as never as Deps
  return { deps, novelProvider }
}

describe('novels', () => {
  it('uses managed DaoSearch, then the saved key, and keeps the originals available [spec: novels/daosearch-access]', async () => {
    const { deps, novelProvider } = createDeps(['qidian', 'jjwxc'])
    const managed = vi.fn(async () => true)
    const browse = vi.fn(async () => ({ items: [item('qidian', '1')], page: 1, totalPages: 1 }))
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
    const catalogue = { managed, browse, genres, novel, search }
    const emptySettings = { listAddons: async () => [] }
    const configured = { ...deps, novelCatalogue: catalogue }
    const query = { platform: 'qidian' as const, genre: '玄幻' }
    await expect(browseNovels(configured, query, 'en-US')).resolves.toMatchObject({ page: 1 })
    expect(browse).toHaveBeenLastCalledWith(query, null, 'en-US')
    await expect(listNovelGenres(configured, 'qidian')).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(getNovel(configured, 'qidian:novel:1', 'en-US')).resolves.toMatchObject({ chapterCount: 1 })
    expect(novel).toHaveBeenCalledWith('qidian', '1', null, 'en-US')
    await expect(searchNovels(configured, '玄幻')).resolves.toEqual([item('qidian', '1')])
    const ownKey = {
      ...configured,
      metadataSettingsRepo: {
        ...deps.metadataSettingsRepo,
        listAddons: async () => [
          { id: 'daosearch' as const, apiKey: 'project-test-key', enabled: true, updatedAt: '' },
        ],
      },
    }
    await browseNovels(ownKey, query, 'en-US')
    expect(browse).toHaveBeenLastCalledWith(query, 'project-test-key', 'en-US')
    const noKey = { ...configured, metadataSettingsRepo: { ...deps.metadataSettingsRepo, ...emptySettings } }
    await browseNovels(noKey, query)
    expect(browse).toHaveBeenLastCalledWith(query, null, undefined)
    managed.mockResolvedValue(false)
    await expect(browseNovels(noKey, query)).resolves.toBeNull()
    await expect(listNovelGenres(noKey, 'qidian')).resolves.toBeNull()
    await listNovelChapters(noKey, 'qidian:novel:1')
    expect(novelProvider.chapters).toHaveBeenCalledOnce()
  })
  it("searches every platform AirMeta serves, each platform's best first [spec: novels/search]", async () => {
    const { deps, novelProvider } = createDeps(['qidian', 'jjwxc'], async (platform) =>
      platform === 'qidian' ? [item('qidian', '1'), item('qidian', '2'), item('qidian', '3')] : [item('jjwxc', '9')],
    )
    const found = await searchNovels(deps, '诡秘')
    expect(found.map((novel) => novel.mediaKey)).toEqual([
      'qidian:novel:1',
      'jjwxc:novel:9',
      'qidian:novel:2',
      'qidian:novel:3',
    ])
    expect(novelProvider.search.mock.calls).toEqual([
      ['https://airmeta.test/v1/qidian', 'qidian', '诡秘'],
      ['https://airmeta.test/v1/jjwxc', 'jjwxc', '诡秘'],
    ])

    // A platform that cannot be read now is left out.
    const halfDown = createDeps(['qidian', 'jjwxc'], async (platform) => {
      if (platform === 'jjwxc') throw new NovelProviderError('down', 502)
      return [item('qidian', '1')]
    })
    expect((await searchNovels(halfDown.deps, 'x')).map((novel) => novel.mediaKey)).toEqual(['qidian:novel:1'])
    // One AirMeta does not serve is not asked.
    const onlyJjwxc = createDeps(['jjwxc'], async (platform) => [item(platform, '7')])
    expect((await searchNovels(onlyJjwxc.deps, 'x')).map((novel) => novel.platform)).toEqual(['jjwxc'])
    expect(onlyJjwxc.novelProvider.search).toHaveBeenCalledTimes(1)

    // It fails only when no platform can be read.
    const allDown = createDeps(['qidian', 'jjwxc'], async () => {
      throw new NovelProviderError('down', 502)
    })
    await expect(searchNovels(allDown.deps, 'x')).rejects.toMatchObject({ status: 502 })
    const oddFailure = createDeps(['qidian'], async () => Promise.reject('boom'))
    await expect(searchNovels(oddFailure.deps, 'x')).rejects.toMatchObject({ status: 502 })
    await expect(searchNovels(createDeps([]).deps, 'x')).rejects.toMatchObject({ status: 503 })
  })

  it("reads a novel and its chapters from its platform's mirror", async () => {
    const { deps, novelProvider } = createDeps(['qidian', 'jjwxc'])
    await expect(getNovel(deps, 'qidian:novel:1010868264')).resolves.toMatchObject({ id: '1010868264' })
    await listNovelChapters(deps, 'jjwxc:novel:4472787')
    expect(novelProvider.novel).toHaveBeenCalledWith('https://airmeta.test/v1/qidian', 'qidian', '1010868264')
    expect(novelProvider.chapters).toHaveBeenCalledWith('https://airmeta.test/v1/jjwxc', 'jjwxc', '4472787')
  })

  it('finds no novel at a key that names none, and says so while AirMeta does not serve its platform', async () => {
    const { deps } = createDeps(['qidian'])
    await expect(getNovel(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: 404 })
    await expect(listNovelChapters(deps, 'jjwxc:novel:1')).rejects.toMatchObject({ status: 503 })
  })
})
