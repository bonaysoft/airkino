import { bookWork } from '@server/test-support/composed-books'
import { describe, expect, it, vi } from 'vitest'
import { createAirMetaBooks } from '../gateways/airmeta-books'
import { getBookAuthor, listBookAuthorWorks } from './book-authors'
import type { Deps } from './deps'

function fixture(body: unknown) {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(body))
  const deps = {
    composedBooks: createAirMetaBooks('https://airmeta.test', fetcher),
    metadataCloud: {
      providers: async () => ['doubanbook'],
      baseUrl: () => 'https://airmeta.test/api/mirrors/doubanbook',
    },
  } as unknown as Deps
  return { deps, fetcher }
}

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
    expect(String(fetcher.mock.calls[0][0])).toBe('https://airmeta.test/api/book/authors/douban%3A123?lang=zh')
  })

  it('reads author works in one page [spec: books/author-by-id, books/airmeta-author-works]', async () => {
    const { deps, fetcher } = fixture({
      items: [bookWork({ work: null, doubanIds: ['123'], isbnCount: 10 })],
      pagination: { page: 2, pageSize: 10, total: 20, totalPages: 2 },
    })
    expect(await listBookAuthorWorks(deps, 'douban-123', 2, 60)).toMatchObject({
      pageSize: 10,
      results: [{ mediaKey: 'doubanbook:book:123', isbnCount: 10 }],
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(String(fetcher.mock.calls[0][0])).toContain(
      '/api/book/authors/douban%3A123/works?page=2&pageSize=50&orderBy=popularity+desc',
    )
    expect(() => listBookAuthorWorks(deps, 'bad', 1, 20)).toThrow('Unsupported book author')
  })
})
