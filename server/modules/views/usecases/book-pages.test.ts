import { getBook } from '@server/modules/metadata'
import { createAirMetaBooks } from '@server/modules/metadata/gateways/airmeta-books'
import { bookWork } from '@server/test-support/composed-books'
import { describe, expect, it, vi } from 'vitest'
import { discoverBooks, getBookEdition, readDoubanBookChart, readDoubanCover, searchBooks } from './book-pages'
import type { Deps } from './deps'

function fixture(body: unknown, off = false) {
  const fetcher = vi.fn<typeof fetch>(async () => (body instanceof Response ? body : Response.json(body)))
  const doubanCover = vi.fn(async () => new Response('cover'))
  const deps = {
    composedBooks: createAirMetaBooks('https://airmeta.test', fetcher),
    metadataCloud: {
      providers: async () => ['openlibrary', 'doubanbook', 'googlebooks'],
      baseUrl: (id: string) => `https://airmeta.test/api/mirrors/${id}`,
    },
    metadataSettingsRepo: { listAddons: async () => (off ? [{ id: 'doubanbook', enabled: false }] : []) },
    doubanCover,
  } as unknown as Deps
  return { deps, fetcher, url: () => new URL(String(fetcher.mock.calls[0][0])) }
}

describe('composed books', () => {
  it('renders composed search cards in one read [spec: books/search-in-chinese]', async () => {
    const coverUrl = 'https://img1.doubanio.com/view/subject/l/public/a.jpg'
    const { deps, fetcher, url } = fixture({
      items: [
        bookWork({ localizedTitle: '沙丘', coverUrl }),
        bookWork({ work: null, doubanId: '123' }),
        bookWork({ work: null }),
      ],
      pagination: { page: 1, pageSize: 40, total: null, totalPages: null },
    })
    expect(
      (await searchBooks(deps, '沙丘', 1, 60, { signal: new AbortController().signal }, 'zh')).results,
    ).toMatchObject([
      {
        title: '沙丘',
        mediaKey: 'openlibrary:work:OL1W',
        coverUrl: `/api/book-covers/douban?url=${encodeURIComponent(coverUrl)}`,
      },
      { mediaKey: 'doubanbook:book:123' },
    ])
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(url().pathname).toBe('/api/book/works')
    expect(url().searchParams.get('q')).toBe('沙丘')
    expect(url().searchParams.get('lang')).toBe('zh')
    expect(url().searchParams.get('pageSize')).toBe('40')
  })

  it.each([
    ['trending', 'charts/trending'],
    ['subject', 'works'],
    ['author', 'works'],
  ] as const)('reads the %s list once', async (mode, path) => {
    const { deps, fetcher, url } = fixture({
      items: [],
      pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
    })
    const filter = mode === 'subject' ? { subject: 'science fiction' } : mode === 'author' ? { author: 'Le Guin' } : {}
    expect(
      await discoverBooks(deps, { mode, period: 'weekly', page: 2, pageSize: 20, ...filter, language: 'zh-CN' }),
    ).toMatchObject({
      page: 2,
      totalResults: 21,
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(url().pathname).toBe(`/api/book/${path}`)
    if (mode === 'trending') expect(url().searchParams.get('period')).toBe('weekly')
    if (mode === 'subject') expect(url().searchParams.get('subject')).toBe('science fiction')
    if (mode === 'author') expect(url().searchParams.get('authorName')).toBe('Le Guin')
    expect(url().searchParams.get('lang')).toBe(mode === 'author' ? null : 'zh-CN')
  })

  it.each([
    'top250',
    'latest',
  ] as const)('reads the composed Douban %s chart [spec: books/douban-charts]', async (list) => {
    const { deps, url } = fixture({ items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 } })
    await readDoubanBookChart(deps, { list, page: 1, pageSize: 20 })
    expect(url().pathname).toBe(`/api/book/charts/douban-${list === 'latest' ? 'new' : list}`)
  })

  it('honours the Douban switch for its chart, detail and cover [spec: metadata/source-listed-before-use, metadata/keyed-source-on-with-key, metadata/title-changing-source-starts-off]', async () => {
    const { deps, fetcher } = fixture(null, true)
    await expect(readDoubanBookChart(deps, { list: 'top250', page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 404,
    })
    await expect(getBook(deps, 'doubanbook:book:123')).rejects.toMatchObject({ status: 404 })
    await expect(readDoubanCover(deps, 'https://cover.test')).resolves.toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
    expect(await readDoubanCover(fixture(null).deps, 'https://cover.test')).toBeInstanceOf(Response)
  })

  it('excludes disabled Douban data and preserves the composed Google Books rating', async () => {
    const { deps, url, fetcher } = fixture({
      items: [bookWork(), bookWork({ work: null, doubanId: '123' })],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    })
    vi.spyOn(deps.metadataSettingsRepo, 'listAddons').mockResolvedValue([
      { id: 'doubanbook', enabled: false, apiKey: null, updatedAt: '2026-12-05T00:00:00Z' },
    ])
    expect((await searchBooks(deps, '沙丘', 1, 20)).results.map(({ mediaKey }) => mediaKey)).toEqual([
      'openlibrary:work:OL1W',
    ])
    expect(url().searchParams.get('exclude')).toBe('douban')
    fetcher.mockResolvedValueOnce(Response.json(bookWork({ rating: { value: 4, count: 5, source: 'googlebooks' } })))
    expect((await getBook(deps, 'openlibrary:work:OL1W')).rating).toEqual({
      value: 4,
      votes: 5,
      scale: 5,
      url: null,
      source: 'googlebooks',
    })
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('exclude')).toBe('douban')
  })

  it('keeps the Douban address of a work Open Library does not know [spec: books/not-in-open-library]', async () => {
    const { deps, url } = fixture(bookWork({ work: null, requestedId: 'douban:123', isbns13: ['9780140328721'] }))
    expect(await getBook(deps, 'doubanbook:book:123')).toMatchObject({
      mediaKey: 'doubanbook:book:123',
      isbnCandidates: ['9780140328721'],
    })
    expect(url().searchParams.has('exclude')).toBe(false)
  })

  it('uses the composed canonical address and edition facts [spec: books/edition-facts]', async () => {
    const isbn = '9780140328721'
    const { deps, fetcher, url } = fixture(
      bookWork({
        requestedId: `isbn:${isbn}`,
        localizedTitle: '沙丘',
        originalTitle: 'Dune',
        coverUrl: 'https://covers.test/1.jpg',
        authors: [
          { id: 'OL1A', name: 'Frank Herbert', doubanId: '42' },
          { id: 'OL2A', name: null },
        ],
        isbns13: [isbn],
        isbnCount: 12,
        rating: { value: 9, count: 87, source: 'doubanbook' },
        editions: [{ key: 'OL2M', title: 'Dune', year: 1965, isbn13: isbn, language: 'eng' }],
      }),
    )
    expect(await getBook(deps, `isbn:book:${isbn}`, 'zh')).toMatchObject({
      mediaKey: 'openlibrary:work:OL1W',
      title: '沙丘',
      isbnCandidates: [isbn],
      isbnCount: 12,
      authorIds: ['OL1A', 'douban-42', 'OL2A'],
      rating: { value: 9, votes: 87, scale: 10 },
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(url().pathname).toBe(`/api/book/works/isbn%3A${isbn}`)
    expect(url().searchParams.get('lang')).toBe('zh')
    expect(await getBookEdition(deps, isbn)).toMatchObject({ editionKey: 'openlibrary:edition:OL2M' })
  })

  it('keeps the alias address of an unmatched book [spec: books/not-in-open-library]', async () => {
    const { deps } = fixture(bookWork({ work: null, requestedId: 'douban:123' }))
    expect(await getBook(deps, 'doubanbook:book:123')).toMatchObject({ mediaKey: 'doubanbook:book:123', workKey: null })
    await expect(getBook(deps, 'tmdb:movie:1')).rejects.toMatchObject({ status: 400 })
  })

  it.each([
    [404, 404],
    [422, 400],
    [502, 502],
  ])('preserves book errors (%s)', async (status, mapped) => {
    const { deps, fetcher } = fixture(new Response('error', { status }))
    await expect(getBook(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: mapped })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('reports transport failures as book provider errors', async () => {
    const { deps, fetcher } = fixture(null)
    fetcher.mockRejectedValueOnce(new Error('connection lost'))
    await expect(getBook(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: 502 })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('propagates AirMeta busy and malformed responses', async () => {
    const { deps, fetcher } = fixture(new Response(null, { status: 429, headers: { 'Retry-After': '90' } }))
    await expect(getBook(deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ retryAfterSeconds: 90 })
    expect(fetcher).toHaveBeenCalledTimes(1)
    await expect(getBook(fixture({}).deps, 'openlibrary:work:OL1W')).rejects.toMatchObject({ status: 502 })
  })
})
