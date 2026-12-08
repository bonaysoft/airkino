import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { multiSearch, musicSearch } from './music-search'

const input = { q: 'Artist', page: 1, pageSize: 20 }

describe('composed music search', () => {
  it('searches all three catalogues without reading the provider connection', async () => {
    const composedMusicSearch = { albums: vi.fn(), artists: vi.fn(), songs: vi.fn() }
    const findEnabled = vi.fn()
    const deps = { composedMusicSearch, mediaSourcesRepo: { findEnabled } } as unknown as Deps
    const options = { signal: new AbortController().signal }
    const search = musicSearch(deps, options)
    await search.albums(input)
    await search.artists('Artist')
    await search.songs('Song')
    expect(composedMusicSearch.albums).toHaveBeenCalledExactlyOnceWith(input, options)
    expect(composedMusicSearch.artists).toHaveBeenCalledExactlyOnceWith('Artist', options)
    expect(composedMusicSearch.songs).toHaveBeenCalledExactlyOnceWith('Song', options)
    expect(findEnabled).not.toHaveBeenCalled()
  })
})

describe('composed multi search', () => {
  const workBook = {
    work: 'OL1W',
    title: 'Dune',
    localizedTitle: null,
    authors: [{ id: 'OL1A', name: 'Frank Herbert' }],
    languages: ['eng'],
    firstPublishYear: 1965,
    coverUrl: 'https://covers.test/dune.jpg',
    isbns13: ['9780441172719'],
  }
  const doubanBook = {
    work: null,
    doubanId: '1007305',
    title: '沙丘',
    localizedTitle: null,
    authors: [{ id: null, doubanId: '123', name: '弗兰克·赫伯特' }],
    languages: ['chi'],
    firstPublishYear: 2006,
    coverUrl: 'https://img1.doubanio.com/view/subject/l/public/s1.jpg',
    isbns13: ['9787539923895'],
  }

  it('excludes Douban and drops Douban-only rows when Douban Book is off', async () => {
    const search = vi.fn().mockResolvedValueOnce({
      albums: { items: [], degraded: false },
      artists: { items: [], degraded: false },
      songs: { items: [], degraded: false },
      books: {
        items: [workBook, doubanBook],
        pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
        degraded: true,
      },
      degraded: true,
    })
    const deps = {
      composedMultiSearch: { search },
      metadataCloud: { baseUrl: (id: string) => `https://airmeta.test/${id}`, providers: async () => ['openlibrary'] },
      metadataSettingsRepo: { listAddons: async () => [] },
    } as unknown as Deps
    const options = { signal: new AbortController().signal }
    const result = await multiSearch(deps, { q: 'dune', pageSize: 20, language: 'zh-CN' }, options)
    expect(search).toHaveBeenCalledExactlyOnceWith(
      { q: 'dune', pageSize: 20, language: 'zh-CN', exclude: ['douban'] },
      options,
    )
    expect(result.books.degraded).toBe(true)
    expect(result.books.items.map(({ mediaKey }) => mediaKey)).toEqual(['openlibrary:work:OL1W'])
  })

  it('includes Douban and proxies Douban covers when Douban Book is enabled', async () => {
    const search = vi.fn().mockResolvedValueOnce({
      albums: { items: [], degraded: false },
      artists: { items: [], degraded: false },
      songs: { items: [], degraded: false },
      books: {
        items: [workBook, doubanBook],
        pagination: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
      },
      degraded: false,
    })
    const deps = {
      composedMultiSearch: { search },
      metadataCloud: {
        baseUrl: (id: string) => `https://airmeta.test/${id}`,
        providers: async () => ['openlibrary', 'doubanbook'],
      },
      metadataSettingsRepo: {
        listAddons: async () => [{ id: 'doubanbook', enabled: true, apiKey: null, updatedAt: null }],
      },
    } as unknown as Deps
    const result = await multiSearch(deps, { q: '沙丘', pageSize: 20, language: 'zh-CN' })
    expect(search).toHaveBeenCalledExactlyOnceWith(
      { q: '沙丘', pageSize: 20, language: 'zh-CN', exclude: undefined },
      undefined,
    )
    expect(result.books.items).toMatchObject([
      { mediaKey: 'openlibrary:work:OL1W' },
      {
        mediaKey: 'doubanbook:book:1007305',
        coverUrl: '/api/book-covers/douban?url=https%3A%2F%2Fimg1.doubanio.com%2Fview%2Fsubject%2Fl%2Fpublic%2Fs1.jpg',
      },
    ])
  })

  it('requires composedMultiSearch on deps', async () => {
    await expect(multiSearch({} as unknown as Deps, { q: 'dune', pageSize: 20 })).rejects.toThrow(
      'Multi search requires the composed AirMeta search.',
    )
  })
})
