import { listLibraryBooks } from '@server/modules/library'
import { createAirMetaBooks } from '@server/modules/metadata/gateways/airmeta-books'
import { bookWork } from '@server/test-support/composed-books'
import { describe, expect, it, vi } from 'vitest'
import { getBookAuthor, listBookAuthorWorks, listRelatedBookWorks } from './book-authors'
import { heldBooksByAuthor } from './composed-pages'
import type { Deps } from './deps'

function fixture(body: unknown) {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(body))
  const deps = {
    composedBooks: createAirMetaBooks('https://airmeta.test', fetcher),
    metadataCloud: { providers: async () => ['doubanbook'], baseUrl: () => 'https://airmeta.test/v1/doubanbook' },
  } as unknown as Deps
  return { deps, fetcher }
}

vi.mock('@server/modules/library', async (original) => ({
  ...(await original<typeof import('@server/modules/library')>()),
  listLibraryBooks: async () => [
    { mediaKey: 'one', authorIds: ['OL1A'], authors: ['Author'] },
    { mediaKey: 'two', authorRefs: [{ id: 'OL1A', name: 'Author' }], authors: ['Author'] },
    { mediaKey: 'three', authors: ['Author'] },
  ],
}))

describe('composed authors', () => {
  it.each([
    ['wikipedia', 'https://en.wikipedia.org/wiki/Example'],
    ['doubanbook', 'https://www.douban.com/personage/1'],
    ['openlibrary', 'https://openlibrary.org/authors/OL1A'],
  ])('maps a composed profile with a %s biography [spec: books/author-page]', async (source, url) => {
    const { deps, fetcher } = fixture({
      id: 'douban:123',
      name: 'Author',
      alternateNames: [],
      photoUrl: null,
      birthYear: null,
      deathYear: null,
      biography: { summary: 'Biography', url },
    })
    expect(await getBookAuthor(deps, 'douban-123', 'zh')).toMatchObject({
      id: 'douban-123',
      biography: { text: 'Biography', url, source },
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0][0])).toBe('https://airmeta.test/v1/books/authors/douban%3A123?lang=zh')
  })

  it('marks related works held by the drive in the same response', async () => {
    const { deps, fetcher } = fixture({
      items: [bookWork(), bookWork({ work: 'OL2W' })],
      pagination: { page: 1, pageSize: 12, total: 2, totalPages: 1 },
    })
    deps.bookLibraryRepo = { listFiles: async () => [{ book: { bookKey: 'openlibrary:work:OL1W' } }] } as never
    expect((await listRelatedBookWorks(deps, 'OL1A', 1, 12)).results.map(({ held }) => held)).toEqual([true, false])
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('matches held author credits with zero public reads', async () => {
    const { deps, fetcher } = fixture(null)
    expect(heldBooksByAuthor(await listLibraryBooks(deps, 'user'), 'OL1A').map(({ mediaKey }) => mediaKey)).toEqual([
      'one',
      'two',
    ])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('reads author works in one page [spec: books/author-by-id]', async () => {
    const { deps, fetcher } = fixture({
      items: [bookWork({ work: null, doubanIds: ['123'], isbnCount: 10 })],
      pagination: { page: 2, pageSize: 10, total: 20, totalPages: 2 },
    })
    expect(await listBookAuthorWorks(deps, 'douban-123', 2, 60)).toMatchObject({
      pageSize: 10,
      results: [{ mediaKey: 'doubanbook:book:123', isbnCount: 10 }],
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0][0])).toContain('/authors/douban%3A123/works?page=2&pageSize=50&sort=popular')
    expect(() => listBookAuthorWorks(deps, 'bad', 1, 20)).toThrow('Unsupported book author')
  })
})
