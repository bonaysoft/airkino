import type { BookSearchItem, LibraryBook } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { getBookAuthor, listBookAuthorWorks } from './book-authors'
import type { Deps } from './deps'
import { listHeldBooksByAuthor } from './held-books-by-author'
import type { BookIdentityRecord } from './ports'
import {
  BookProviderError,
  type DoubanAuthorWorks,
  type DoubanBookEdition,
  type DoubanPersonage,
  type OpenLibraryAuthor,
} from './ports'

const LIU: OpenLibraryAuthor = {
  id: 'OL7044246A',
  name: '刘慈欣',
  alternateNames: ['Cixin Liu', 'Liu Cixin'],
  birthYear: 1963,
  deathYear: null,
  bio: 'Chinese science fiction writer',
  photoUrl: 'https://covers.openlibrary.org/a/id/10246623-L.jpg',
  wikidataId: 'Q607588',
}

const personage: DoubanPersonage = {
  id: '27484095',
  name: '刘慈欣',
  latinName: 'Cixin Liu',
  photoUrl: 'https://img3.doubanio.com/view/personage/l/public/b0abd4f5c19e302e1080e5ef3356be1b.jpg',
  bio: '中国当代科幻小说的主要代表作家。',
  birthYear: 1963,
}

const doubanWorks = (overrides: Partial<DoubanAuthorWorks> = {}): DoubanAuthorWorks => ({
  id: '4561353',
  personageId: '27484095',
  name: '刘慈欣 Cixin Liu',
  total: 139,
  pageSize: 10,
  items: [
    { id: '2567698', title: '三体', authors: ['刘慈欣'], year: 2008, coverUrl: null, rating: 8.9, votes: 519786 },
    { id: '36622888', title: '三体漫画', authors: ['蔡劲'], year: 2023, coverUrl: null, rating: 9, votes: 18 },
  ],
  ...overrides,
})

const work = (id: string, authorId = 'OL7044246A'): BookSearchItem => ({
  mediaKey: `openlibrary:work:${id}`,
  title: id,
  authors: ['刘慈欣'],
  authorRefs: [{ name: '刘慈欣', id: authorId }],
  languages: [],
  firstPublishYear: null,
  coverUrl: null,
  isbnCandidates: [],
  editionKeys: [],
  aliases: [],
})

const held = (mediaKey: string, authors = ['刘慈欣']): LibraryBook => ({
  mediaKey,
  title: mediaKey,
  authors,
  firstPublishYear: null,
  coverUrl: null,
  subjects: [],
  formats: ['ebook'],
  progress: [],
  addedAt: '2026-12-04T00:00:00.000Z',
})

function authorDeps(
  options: {
    author?: OpenLibraryAuthor
    biography?: { summary: string; url: string } | null
    doubanIds?: string[]
    matchAuthor?: string | null
    library?: LibraryBook[]
    works?: BookSearchItem[]
    douban?: Partial<Record<string, DoubanBookEdition['authorRefs']>>
    isbnWorks?: Record<string, string>
    matchAuthorFails?: boolean
    listed?: string[]
  } = {},
) {
  const listed = options.listed ?? ['openlibrary', 'doubanbook', 'wikidata', 'wikipedia']
  const bookProvider = {
    author: vi.fn(async (_source: unknown, id: string) => {
      if (options.author && options.author.id === id) return options.author
      if (id === LIU.id) return LIU
      throw new BookProviderError('Book not found in Open Library.', 404)
    }),
    authorWorks: vi.fn(async (_source: unknown, _id: string, page: number) => ({
      results: options.works ?? [work('OL17267881W')],
      page,
      totalPages: 1,
      totalResults: (options.works ?? [work('OL17267881W')]).length,
    })),
  }
  const bookAddons = {
    doubanAuthorWorks: vi.fn(async (_base: string, id: string, page: number) => {
      if (id !== '4561353') throw new BookProviderError('Author not found on Douban.', 404)
      return { ...doubanWorks(), items: page === 1 ? doubanWorks().items : [] }
    }),
    doubanPersonage: vi.fn(async (_base: string, id: string) => (id === '27484095' ? personage : null)),
    doubanBook: vi.fn(async (_base: string, id: string) => ({
      authorRefs: options.douban?.[id] ?? [],
    })),
    doubanByIsbn: vi.fn(async (_base: string, isbn: string) =>
      options.douban?.[isbn] ? { authorRefs: options.douban[isbn] } : null,
    ),
  }
  const artistProfile = {
    person: vi.fn(async () => ({
      biography: options.biography === undefined ? null : options.biography,
      doubanIds: options.doubanIds ?? [],
    })),
  }
  const matches = new Map<string, BookIdentityRecord>()
  const deps = {
    instanceSettingsRepo: { getMany: async () => ({}) },
    bookIdentitiesRepo: {
      list: async (keys: string[]) => [...matches.values()].filter(({ mediaKey }) => keys.includes(mediaKey)),
      save: async (record: BookIdentityRecord) => {
        matches.set(record.mediaKey, record)
      },
    },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: {
      baseUrl: (provider: string) => `https://metadata.airkino.test/v1/${provider}`,
      providers: async () => listed,
    },
    metadataSettingsRepo: {
      getPreferences: async () => null,
      listAddons: async () => [
        { id: 'doubanbook', enabled: true, apiKey: null, updatedAt: '2026-12-04T00:00:00.000Z' },
      ],
    },
    bookLibraryRepo: { listFiles: async () => [], listProgress: async () => [] },
    bookProvider,
    bookAddons,
    artistProfile,
    bookIds: {
      match: vi.fn(async ({ id }: { id: string }) =>
        options.isbnWorks?.[id]
          ? { openLibraryWork: options.isbnWorks[id], isbn13: [id], title: null, author: null }
          : null,
      ),
      matchAuthor: vi.fn(async () => {
        if (options.matchAuthorFails) throw new Error('AirMeta unreachable')
        return 'matchAuthor' in options ? options.matchAuthor : undefined
      }),
    },
  } as never as Deps
  return { deps, bookProvider, bookAddons, artistProfile, library: options.library ?? [] }
}

vi.mock('./book-files', () => ({
  listLibraryBooks: vi.fn(async (deps: { __library?: LibraryBook[] }) => deps.__library ?? []),
}))

function withLibrary(deps: Deps, library: LibraryBook[]): Deps {
  return Object.assign(deps, { __library: library })
}

describe('an author page [spec: books/author-page]', () => {
  it('shows an Open Library author with their photo, life years and Wikipedia biography', async () => {
    const { deps, artistProfile, bookAddons } = authorDeps({
      biography: {
        summary: 'Liu Cixin is a Chinese science fiction writer.',
        url: 'https://en.wikipedia.org/wiki/Liu_Cixin',
      },
    })
    const author = await getBookAuthor(deps, 'OL7044246A', 'en-US')
    expect(author).toMatchObject({
      id: 'OL7044246A',
      name: '刘慈欣',
      photoUrl: LIU.photoUrl,
      birthYear: 1963,
      biography: { source: 'wikipedia', text: 'Liu Cixin is a Chinese science fiction writer.' },
    })
    expect(artistProfile.person).toHaveBeenCalledWith(expect.anything(), 'Q607588')
    // Nothing is missing for an English reader, so Douban is not asked.
    expect(bookAddons.doubanPersonage).not.toHaveBeenCalled()
  })

  it('gives a Chinese reader the Douban biography from the ids Wikidata keeps for the author', async () => {
    const { deps } = authorDeps({
      biography: {
        summary: 'Liu Cixin is a Chinese science fiction writer.',
        url: 'https://en.wikipedia.org/wiki/Liu_Cixin',
      },
      // Wikidata holds the book-author id and the person id; either leads to the person.
      doubanIds: ['4561353', '27484095'],
    })
    const author = await getBookAuthor(deps, 'OL7044246A', 'zh-CN')
    expect(author.biography).toEqual({
      source: 'doubanbook',
      text: personage.bio,
      url: 'https://www.douban.com/personage/27484095/',
    })
  })

  it('opens a Douban author AirMeta maps as that Open Library author', async () => {
    const { deps } = authorDeps({ matchAuthor: 'OL7044246A' })
    expect((await getBookAuthor(deps, 'douban-4561353')).id).toBe('OL7044246A')
  })

  it('reads a Douban author AirMeta does not map from Douban alone', async () => {
    const { deps } = authorDeps({ matchAuthor: null })
    const author = await getBookAuthor(deps, 'douban-4561353')
    expect(author).toMatchObject({
      id: 'douban-4561353',
      name: '刘慈欣',
      alternateNames: ['Cixin Liu'],
      birthYear: 1963,
      photoUrl: `/api/book-covers/douban?url=${encodeURIComponent(personage.photoUrl ?? '')}`,
      biography: { source: 'doubanbook' },
    })
  })

  it('refuses an id that names no author, and a Douban author while Douban Book is off', async () => {
    const { deps } = authorDeps()
    await expect(getBookAuthor(deps, 'Le Guin')).rejects.toMatchObject({ status: 400 })
    const off = authorDeps({ listed: ['openlibrary'] })
    await expect(getBookAuthor(off.deps, 'douban-4561353')).rejects.toMatchObject({ status: 404 })
  })

  it("lists a Douban author's works a page at a time in Douban's page size, crediting them by id", async () => {
    const { deps } = authorDeps()
    const page = await listBookAuthorWorks(deps, 'douban-4561353', 1, 24)
    expect(page).toMatchObject({ page: 1, totalPages: 14, totalResults: 139, pageSize: 10 })
    expect(page.results[0]).toMatchObject({
      mediaKey: 'doubanbook:book:2567698',
      authorRefs: [{ name: '刘慈欣', id: 'douban-4561353' }],
    })
    // A book another person is credited first on carries no claim to this author.
    expect(page.results[1].authorRefs).toBeUndefined()
  })
})

describe('authors told apart by id [spec: books/author-by-id]', () => {
  it("reads an Open Library author's works by their id", async () => {
    const { deps, bookProvider } = authorDeps()
    await listBookAuthorWorks(deps, 'OL7044246A', 2, 12)
    expect(bookProvider.authorWorks).toHaveBeenCalledWith(expect.anything(), 'OL7044246A', 2, 12)
  })

  it("counts a held book as the author's only when its ids agree, not when it only shares the name", async () => {
    const { deps } = authorDeps({
      doubanIds: ['4561353'],
      works: [work('OL17267881W')],
      douban: {
        '2567698': [{ name: '刘慈欣', id: 'douban-4561353' }],
        // Another 刘慈欣 on Douban.
        '9999999': [{ name: '刘慈欣', id: 'douban-1111111' }],
      },
    })
    const library = [
      held('openlibrary:work:OL17267881W'),
      // Same name, another Open Library record.
      held('openlibrary:work:OL99999W'),
      held('doubanbook:book:2567698'),
      held('doubanbook:book:9999999'),
      held('openlibrary:work:OL1W', ['Ursula K. Le Guin']),
    ]
    const books = await listHeldBooksByAuthor(withLibrary(deps, library), 'user-1', 'OL7044246A')
    expect(books.map((book) => book.mediaKey)).toEqual(['openlibrary:work:OL17267881W', 'doubanbook:book:2567698'])
  })

  it('counts a held book for a Douban author by the Douban id its page credits', async () => {
    const { deps } = authorDeps({
      douban: {
        '2567698': [{ name: '刘慈欣', id: 'douban-4561353' }],
        '9999999': [{ name: '刘慈欣', id: 'douban-1111111' }],
      },
    })
    const library = [held('doubanbook:book:2567698'), held('doubanbook:book:9999999'), held('openlibrary:work:OL1W')]
    const books = await listHeldBooksByAuthor(withLibrary(deps, library), 'user-1', 'douban-4561353')
    expect(books.map((book) => book.mediaKey)).toEqual(['doubanbook:book:2567698'])
  })

  it('counts a held ISBN book by the Open Library work AirMeta maps it to, or by the Douban id its edition credits', async () => {
    const { deps } = authorDeps({
      doubanIds: ['4561353'],
      works: [work('OL17267881W')],
      isbnWorks: { '9787536692930': 'OL17267881W', '9780000000001': 'OL99999W' },
      douban: {
        '9787229100605': [{ name: '刘慈欣', id: 'douban-4561353' }],
        '9780000000001': [{ name: '刘慈欣', id: 'douban-1111111' }],
      },
    })
    const library = [
      held('isbn:book:9787536692930'),
      held('isbn:book:9787229100605'),
      // Mapped to another record's work, and credited on Douban to another 刘慈欣.
      held('isbn:book:9780000000001'),
      // Not a book key at all.
      held('tmdb:movie:1'),
    ]
    const books = await listHeldBooksByAuthor(withLibrary(deps, library), 'user-1', 'OL7044246A')
    expect(books.map((book) => book.mediaKey)).toEqual(['isbn:book:9787536692930', 'isbn:book:9787229100605'])
    expect(deps.bookIds?.match).toHaveBeenCalledTimes(3)
    expect(deps.bookAddons?.doubanByIsbn).toHaveBeenCalledTimes(3)
    vi.mocked(deps.bookIds!.match).mockClear()
    vi.mocked(deps.bookAddons!.doubanByIsbn).mockClear()
    expect(await listHeldBooksByAuthor(withLibrary(deps, library), 'user-1', 'OL7044246A')).toEqual(books)
    expect(deps.bookIds?.match).not.toHaveBeenCalled()
    expect(deps.bookAddons?.doubanByIsbn).not.toHaveBeenCalled()
  })
})

describe('an author page when a source fails', () => {
  it('reads a Douban author from Douban when AirMeta cannot be asked', async () => {
    const { deps } = authorDeps({ matchAuthorFails: true })
    expect((await getBookAuthor(deps, 'douban-4561353')).id).toBe('douban-4561353')
  })

  it('leaves the Douban biography out when none of the Douban ids Wikidata keeps leads to a person', async () => {
    const { deps, bookAddons } = authorDeps({
      biography: {
        summary: 'Liu Cixin is a Chinese science fiction writer.',
        url: 'https://en.wikipedia.org/wiki/Liu_Cixin',
      },
      doubanIds: ['1', '2', '3'],
    })
    const author = await getBookAuthor(deps, 'OL7044246A', 'zh-CN')
    expect(author.biography?.source).toBe('wikipedia')
    // At most two ids are tried.
    expect(bookAddons.doubanPersonage).toHaveBeenCalledTimes(2)
  })
})
