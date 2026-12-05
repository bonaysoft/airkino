import type { BookDetails, BookSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { discoverBooks, getBook, listBookEditions, readDoubanBookChart, readDoubanCover, searchBooks } from './books'
import type { Deps } from './deps'
import {
  type BookIdMatch,
  BookProviderError,
  type DoubanBookEdition,
  type DoubanBookHit,
  type GoogleBooksVolume,
} from './ports'
import { MetadataBusyError } from './resource-errors'

describe('book reads', () => {
  it('go through the Open Library source the admin chose', async () => {
    const page = { results: [], page: 1, totalPages: 0, totalResults: 0 }
    const bookProvider = {
      search: vi.fn(async () => page),
      discover: vi.fn(async () => page),
      details: vi.fn(async () => ({ title: 'Book' })),
      editions: vi.fn(async () => page),
    }
    const deps = {
      mediaSourcesRepo: { findEnabled: async () => null },
      metadataCloud: {
        baseUrl: (provider: string) => `https://metadata.airkino.test/v1/${provider}`,
        providers: async () => ['openlibrary'],
      },
      bookProvider,
    } as never as Deps
    const mirror = { baseUrl: 'https://metadata.airkino.test/v1/openlibrary', language: 'en-US' }

    await searchBooks(deps, 'dune', 1, 20)
    await discoverBooks(deps, { mode: 'trending', period: 'daily', page: 1, pageSize: 20 })
    await getBook(deps, 'openlibrary:work:OL1W')
    await listBookEditions(deps, 'openlibrary:work:OL1W', 2, 20)

    expect(bookProvider.search).toHaveBeenCalledWith(mirror, 'dune', 1, 20)
    expect(bookProvider.discover).toHaveBeenCalledWith(mirror, expect.objectContaining({ mode: 'trending' }))
    expect(bookProvider.details).toHaveBeenCalledWith(mirror, 'openlibrary:work:OL1W')
    expect(bookProvider.editions).toHaveBeenCalledWith(mirror, 'openlibrary:work:OL1W', 2, 20)
  })
})

function bookDetails(overrides: Partial<BookDetails> = {}): BookDetails {
  return {
    mediaKey: 'openlibrary:work:OL17267881W',
    title: 'The Three-Body Problem',
    authors: ['刘慈欣'],
    languages: ['eng', 'chi'],
    firstPublishYear: 2008,
    coverUrl: null,
    isbnCandidates: ['9781466853447', '9789861206066', '9787536692930'],
    editionKeys: [],
    aliases: [],
    description: 'An English description.',
    subjects: [],
    covers: [],
    workKey: 'openlibrary:work:OL17267881W',
    editionKey: null,
    editions: [],
    ...overrides,
  }
}

const doubanEdition = (overrides: Partial<DoubanBookEdition> = {}): DoubanBookEdition => ({
  id: '2567698',
  title: '三体',
  subtitle: null,
  originalTitle: null,
  authors: ['刘慈欣'],
  authorRefs: [{ name: '刘慈欣', id: 'douban-4561353' }],
  translators: [],
  publisher: '重庆出版社',
  publishDate: '2008-1',
  pages: 302,
  isbn: '9787536692930',
  series: '中国科幻基石丛书',
  rating: 8.9,
  votes: 519786,
  coverUrl: 'https://img.doubanio.test/s2768378.jpg',
  summary: '文化大革命如火如荼进行的同时……',
  ...overrides,
})

function bookDeps(
  options: {
    listed?: string[]
    off?: string[]
    details?: BookDetails
    olSearch?: BookSearchItem[]
    ids?: BookIdMatch | null
  } = {},
) {
  const listed = options.listed ?? ['openlibrary', 'doubanbook', 'googlebooks']
  const bookAddons = {
    doubanByIsbn: vi.fn(async (_base: string, isbn: string) => (isbn === '9787536692930' ? doubanEdition() : null)),
    doubanBook: vi.fn(async () => doubanEdition()),
    doubanSearch: vi.fn(async (): Promise<DoubanBookHit[]> => []),
    doubanList: vi.fn(
      async (_base: string, list: string, start: number): Promise<DoubanBookHit[]> =>
        Array.from({ length: list === 'top250' ? 25 : 19 }, (_, index) => ({
          id: String(1000 + start + index),
          title: `书 ${start + index + 1}`,
          authors: ['作者'],
          year: 2026,
          coverUrl: `https://img1.doubanio.com/view/subject/l/public/s${start + index}.jpg`,
          rating: null,
          votes: null,
        })),
    ),
    googleByIsbn: vi.fn(async (): Promise<GoogleBooksVolume | null> => null),
    doubanCover: vi.fn(async () => new Response('jpeg')),
  }
  const bookProvider = {
    search: vi.fn(async () => ({
      results: options.olSearch ?? [],
      page: 1,
      totalPages: 1,
      totalResults: (options.olSearch ?? []).length,
    })),
    details: vi.fn(async () => options.details ?? bookDetails()),
  }
  const deps = {
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: {
      baseUrl: (provider: string) => `https://metadata.airkino.test/v1/${provider}`,
      providers: async () => listed,
    },
    metadataSettingsRepo: {
      getPreferences: async () => null,
      listAddons: async () =>
        (options.off ?? []).map((id) => ({ id, enabled: false, apiKey: null, updatedAt: '2026-12-04T00:00:00.000Z' })),
    },
    bookProvider,
    bookAddons,
    bookIds: 'ids' in options ? { match: vi.fn(async () => options.ids) } : undefined,
  } as never as Deps
  return { deps, bookAddons, bookProvider }
}

describe('a book with what Douban Book and Google Books know of its editions', () => {
  it("shows a Chinese reader Douban's title, score, pages, publisher, series and description [spec: books/edition-facts]", async () => {
    const { deps, bookAddons } = bookDeps()
    const book = await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-CN')

    // Only the Chinese ISBNs are looked up on Douban, mainland editions first for a reader in simplified Chinese.
    expect(bookAddons.doubanByIsbn.mock.calls.map(([, isbn]) => isbn)).toEqual(['9787536692930', '9789861206066'])
    expect(book).toMatchObject({
      title: '三体',
      originalTitle: 'The Three-Body Problem',
      description: '文化大革命如火如荼进行的同时……',
      rating: { source: 'doubanbook', value: 8.9, scale: 10, votes: 519786 },
      pageCount: 302,
      publisher: '重庆出版社',
      series: '中国科幻基石丛书',
      coverUrl: '/api/book-covers/douban?url=https%3A%2F%2Fimg.doubanio.test%2Fs2768378.jpg',
    })
  })

  it("prefers the edition in the reader's script over one more readers rated", async () => {
    const { deps, bookAddons } = bookDeps()
    bookAddons.doubanByIsbn.mockImplementation(async (_base: string, isbn: string) =>
      isbn === '9789861206066'
        ? doubanEdition({ id: '5938333', title: '三體', isbn, votes: 2915 })
        : isbn === '9787536692930'
          ? doubanEdition({ votes: 52 })
          : null,
    )
    expect((await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-CN')).title).toBe('三体')
    expect((await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-TW')).title).toBe('三體')
  })

  it('finds a Chinese reader the edition in their script by title on Douban when Open Library lists none', async () => {
    const { deps, bookAddons } = bookDeps({
      details: bookDetails({ title: '三体', isbnCandidates: ['9781466853447', '9789861206066'] }),
    })
    bookAddons.doubanByIsbn.mockImplementation(async (_base: string, isbn: string) =>
      isbn === '9789861206066' ? doubanEdition({ id: '5938333', title: '三體', isbn, votes: 2915 }) : null,
    )
    bookAddons.doubanSearch.mockResolvedValue([
      { id: '2567698', title: '三体', authors: ['刘慈欣'], year: 2008, coverUrl: null, rating: 8.9, votes: 519786 },
      { id: '3066477', title: '三体Ⅱ', authors: ['刘慈欣'], year: 2008, coverUrl: null, rating: 9.3, votes: 320054 },
    ])
    const book = await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-CN')
    expect(bookAddons.doubanSearch).toHaveBeenCalledWith(expect.any(String), '三体 刘慈欣')
    expect(bookAddons.doubanBook).toHaveBeenCalledWith(expect.any(String), '2567698')
    expect(book).toMatchObject({ title: '三体', rating: { votes: 519786 }, publisher: '重庆出版社' })
  })

  it("keeps Open Library's title and description for other readers, adding what it lacks", async () => {
    const { deps } = bookDeps()
    const book = await getBook(deps, 'openlibrary:work:OL17267881W', 'en-US')
    expect(book.title).toBe('The Three-Body Problem')
    expect(book.originalTitle).toBeUndefined()
    expect(book.description).toBe('An English description.')
    expect(book.pageCount).toBe(302)
  })

  it('stops reading Douban Book and Google Books once each is switched off [spec: admin/metadata-source-before-use]', async () => {
    const { deps, bookAddons } = bookDeps({ off: ['doubanbook', 'googlebooks'] })
    const book = await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-CN')
    await searchBooks(deps, '刘慈欣', 1, 20)
    const cover = await readDoubanCover(deps, 'https://img3.doubanio.com/view/subject/l/public/s2768378.jpg')

    expect(book.title).toBe('The Three-Body Problem')
    expect(cover).toBeNull()
    expect(bookAddons.doubanCover).not.toHaveBeenCalled()
    expect(bookAddons.doubanByIsbn).not.toHaveBeenCalled()
    expect(bookAddons.googleByIsbn).not.toHaveBeenCalled()
    expect(bookAddons.doubanSearch).not.toHaveBeenCalled()
  })

  it('reports a busy Open Library read even when Douban finds a match', async () => {
    const { deps, bookAddons, bookProvider } = bookDeps()
    bookProvider.search.mockRejectedValueOnce(new MetadataBusyError(90))
    bookAddons.doubanSearch.mockResolvedValueOnce([
      { id: '2567698', title: '三体', authors: ['刘慈欣'], year: 2008, coverUrl: null, rating: null, votes: null },
    ])

    const onBusy = vi.fn()
    await expect(searchBooks(deps, '三体', 1, 20, { onBusy })).resolves.toMatchObject({
      results: [{ mediaKey: 'doubanbook:book:2567698' }],
    })
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(90)
  })

  it('does not read Douban Book while AirMeta does not serve it, and reads Google Books directly', async () => {
    const { deps, bookAddons } = bookDeps({ listed: ['openlibrary'] })
    await getBook(deps, 'openlibrary:work:OL17267881W', 'zh-CN')
    expect(bookAddons.doubanByIsbn).not.toHaveBeenCalled()
    expect(bookAddons.googleByIsbn).toHaveBeenCalledWith('https://www.googleapis.com/books/v1', '9781466853447')
  })

  it("uses Google Books' score when Douban has none", async () => {
    const { deps, bookAddons } = bookDeps()
    bookAddons.doubanByIsbn.mockResolvedValue(null)
    bookAddons.googleByIsbn.mockResolvedValue({
      id: 'TiZHrgEACAAJ',
      title: 'The Three-Body Problem',
      authors: ['Cixin Liu'],
      publisher: 'Tor',
      publishedDate: '2016',
      description: null,
      pageCount: 416,
      averageRating: 4,
      ratingsCount: 120,
      isbns: ['9781466853447'],
      language: 'en',
      coverUrl: null,
    })
    const book = await getBook(deps, 'openlibrary:work:OL17267881W', 'en-US')
    expect(book).toMatchObject({
      rating: { source: 'googlebooks', value: 4, scale: 5, votes: 120 },
      pageCount: 416,
      publisher: 'Tor',
    })
  })

  it("reads a Douban book through Open Library's edition of its ISBN while AirMeta cannot answer", async () => {
    const { deps, bookProvider, bookAddons } = bookDeps()
    const book = await getBook(deps, 'doubanbook:book:2567698', 'zh-CN')
    expect(bookProvider.details).toHaveBeenCalledWith(expect.anything(), 'isbn:book:9787536692930')
    expect(bookAddons.doubanByIsbn).not.toHaveBeenCalled()
    expect(book).toMatchObject({ mediaKey: 'openlibrary:work:OL17267881W', title: '三体' })
  })

  it('reads a Douban book Open Library does not have from Douban alone, by its ISBN', async () => {
    const { deps, bookProvider } = bookDeps()
    bookProvider.details.mockRejectedValue(new BookProviderError('Book not found in Open Library.', 404))
    const book = await getBook(deps, 'doubanbook:book:2567698', 'zh-CN')
    expect(book).toMatchObject({
      mediaKey: 'isbn:book:9787536692930',
      title: '三体',
      isbnCandidates: ['9787536692930'],
      rating: { source: 'doubanbook', value: 8.9 },
      coverUrl: '/api/book-covers/douban?url=https%3A%2F%2Fimg.doubanio.test%2Fs2768378.jpg',
    })
  })
})

describe('a book by its ISBN or Douban id', () => {
  const matched: BookIdMatch = {
    openLibraryWork: 'OL17267881W',
    isbn13: ['9787536692930'],
    title: '三体',
    author: '刘慈欣',
  }
  const unmatched: BookIdMatch = {
    openLibraryWork: null,
    isbn13: ['9787309188189'],
    title: '身体与命运',
    author: '王兴',
  }
  const body = doubanEdition({ id: '38991222', title: '身体与命运', authors: ['王兴'], isbn: '9787309188189' })

  it('goes by the Open Library work AirMeta maps its ISBN or Douban id to [spec: books/clean-address]', async () => {
    const { deps, bookProvider } = bookDeps({ ids: matched })
    for (const key of ['isbn:book:9787536692930', 'doubanbook:book:2567698']) {
      bookProvider.details.mockClear()
      const book = await getBook(deps, key, 'zh-CN')
      expect(book.mediaKey).toBe('openlibrary:work:OL17267881W')
      expect(bookProvider.details).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'openlibrary:work:OL17267881W')
    }
    expect(deps.bookIds?.match).toHaveBeenCalledWith({ source: 'isbn', id: '9787536692930' })
    expect(deps.bookIds?.match).toHaveBeenCalledWith({ source: 'douban', id: '2567698' })
    const { bookAddons } = bookDeps()
    bookAddons.doubanBook.mockRejectedValue(new BookProviderError('Douban is down.', 502))
    deps.bookAddons = bookAddons as never
    expect((await getBook(deps, 'doubanbook:book:2567698')).mediaKey).toBe('openlibrary:work:OL17267881W')
  })

  it('reads a book Open Library lacks from Douban by its ISBN, under that ISBN [spec: books/not-in-open-library]', async () => {
    const { deps, bookProvider, bookAddons } = bookDeps({ ids: unmatched })
    bookAddons.doubanByIsbn.mockResolvedValue(body)
    const book = await getBook(deps, 'isbn:book:9787309188189', 'zh-CN')
    expect(bookProvider.details).not.toHaveBeenCalled()
    expect(book).toMatchObject({ mediaKey: 'isbn:book:9787309188189', title: '身体与命运', authors: ['王兴'] })
  })

  it('moves a Douban book Open Library lacks to its ISBN, and keeps its Douban id when it has none', async () => {
    const { deps, bookAddons } = bookDeps({ ids: unmatched })
    bookAddons.doubanBook.mockResolvedValue(body)
    expect((await getBook(deps, 'doubanbook:book:38991222')).mediaKey).toBe('isbn:book:9787309188189')
    const noIsbn = bookDeps({ ids: { ...unmatched, isbn13: [] } })
    noIsbn.bookAddons.doubanBook.mockResolvedValue({ ...body, isbn: null })
    expect((await getBook(noIsbn.deps, 'doubanbook:book:38991222')).mediaKey).toBe('doubanbook:book:38991222')
  })

  it('reads a book Douban does not know from Google Books, and answers 404 for one nobody knows', async () => {
    const { deps, bookAddons } = bookDeps({ ids: unmatched, off: ['doubanbook'] })
    bookAddons.googleByIsbn.mockResolvedValue({
      id: 'g1',
      title: 'Body and Fate',
      authors: ['Wang Xing'],
      publisher: 'Fudan',
      publishedDate: '2025-03',
      description: 'A history.',
      pageCount: 300,
      averageRating: null,
      ratingsCount: null,
      isbns: ['9787309188189'],
      language: 'zh',
      coverUrl: 'https://books.google.test/cover.jpg',
    })
    expect(await getBook(deps, 'isbn:book:9787309188189')).toMatchObject({
      mediaKey: 'isbn:book:9787309188189',
      title: 'Body and Fate',
      firstPublishYear: 2025,
      coverUrl: 'https://books.google.test/cover.jpg',
      pageCount: 300,
    })
    bookAddons.googleByIsbn.mockResolvedValue(null)
    await expect(getBook(deps, 'isbn:book:9787309188189')).rejects.toMatchObject({ status: 404 })
    await expect(getBook(bookDeps({ ids: null }).deps, 'isbn:book:9787309188189')).rejects.toMatchObject({
      status: 404,
    })
    await expect(getBook(deps, 'isbn:book:9787309188180')).rejects.toMatchObject({ status: 400 })
    await expect(getBook(deps, 'doubanbook:book:1')).rejects.toMatchObject({ status: 404 })
  })
})

describe('a book search in Chinese', () => {
  const olWork = (title: string, overrides: Partial<BookSearchItem> = {}): BookSearchItem => ({
    mediaKey: `openlibrary:work:OL${title.length}W`,
    title,
    authors: ['刘慈欣'],
    languages: [],
    firstPublishYear: null,
    coverUrl: null,
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
    ...overrides,
  })
  const hit = (id: string, title: string, votes: number): DoubanBookHit => ({
    id,
    title,
    authors: ['刘慈欣'],
    year: 2008,
    coverUrl: `https://img.doubanio.test/${id}.jpg`,
    rating: 8.8,
    votes,
  })

  it('also searches Douban, listing each work once [spec: books/search-in-chinese]', async () => {
    const threeBody = olWork('三体', { mediaKey: 'openlibrary:work:OL17267881W', isbnCandidates: ['9787536692930'] })
    const dup = olWork('三體', { mediaKey: 'openlibrary:work:OL2W', isbnCandidates: ['9787536692930'] })
    const darkForest = olWork('The Dark Forest', { coverUrl: 'https://covers.openlibrary.test/1-M.jpg' })
    const { deps, bookAddons } = bookDeps({ olSearch: [threeBody, dup, darkForest] })
    bookAddons.doubanSearch.mockResolvedValue([
      hit('36892731', '三体', 52),
      hit('3266609', '流浪地球', 65015),
      hit('2567698', '三体', 519786),
      hit('30443982', '流浪地球', 4858),
      hit('1195590', '带上她的眼睛', 15925),
      hit('35066296', '刘慈欣 带上她的眼睛', 341),
      { ...hit('26668314', '我是刘慈欣', 237), authors: ['杜学文'] },
      hit('33392696', '我是刘慈欣', 136),
    ])

    const page = await searchBooks(deps, '刘慈欣', 1, 20)
    expect(page.results.map((item) => item.mediaKey)).toEqual([
      'openlibrary:work:OL17267881W',
      'doubanbook:book:3266609',
      'doubanbook:book:1195590',
      'doubanbook:book:26668314',
      'openlibrary:work:OL15W',
    ])
    // Open Library's work borrows the cover of Douban's most-rated edition.
    expect(page.results[0].coverUrl).toBe(
      `/api/book-covers/douban?url=${encodeURIComponent('https://img.doubanio.test/2567698.jpg')}`,
    )
    expect(page.totalResults).toBe(5)
  })

  it('searches Open Library alone for other queries and later pages', async () => {
    const { deps, bookAddons } = bookDeps()
    await searchBooks(deps, 'dune', 1, 20)
    await searchBooks(deps, '刘慈欣', 2, 20)
    expect(bookAddons.doubanSearch).not.toHaveBeenCalled()
  })
})

describe("Douban's book lists [spec: books/douban-charts]", () => {
  it('pages the Top 250 as Airkino pages it, each book at its Douban id with its cover through Airkino', async () => {
    const { deps, bookAddons } = bookDeps()
    const page = await readDoubanBookChart(deps, { list: 'top250', page: 2, pageSize: 24 })

    // Books 25 to 48 sit on Douban's first two pages of twenty-five.
    expect(bookAddons.doubanList.mock.calls.map(([base, list, start]) => [base, list, start])).toEqual([
      ['https://metadata.airkino.test/v1/doubanbook', 'top250', 0],
      ['https://metadata.airkino.test/v1/doubanbook', 'top250', 25],
    ])
    expect(page).toMatchObject({ page: 2, totalPages: 11, totalResults: 250 })
    expect(page.results).toHaveLength(24)
    expect(page.results[0]).toMatchObject({
      mediaKey: 'doubanbook:book:1024',
      title: '书 25',
      authors: ['作者'],
      languages: ['chi'],
      firstPublishYear: 2026,
      coverUrl: `/api/book-covers/douban?url=${encodeURIComponent('https://img1.doubanio.com/view/subject/l/public/s24.jpg')}`,
    })
    expect(page.results.at(-1)?.title).toBe('书 48')
  })

  it('reads new books as one page', async () => {
    const { deps } = bookDeps()
    await expect(readDoubanBookChart(deps, { list: 'latest', page: 1, pageSize: 24 })).resolves.toMatchObject({
      totalPages: 1,
      totalResults: 19,
    })
    await expect(readDoubanBookChart(deps, { list: 'latest', page: 2, pageSize: 24 })).resolves.toMatchObject({
      results: [],
    })
  })

  it('reads nothing while Douban Book is turned off', async () => {
    const { deps, bookAddons } = bookDeps({ off: ['doubanbook'] })
    await expect(readDoubanBookChart(deps, { list: 'top250', page: 1, pageSize: 24 })).rejects.toBeInstanceOf(
      BookProviderError,
    )
    expect(bookAddons.doubanList).not.toHaveBeenCalled()
  })
})
