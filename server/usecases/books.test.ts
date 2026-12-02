import { describe, expect, it, vi } from 'vitest'
import { discoverBooks, getBook, listBookEditions, searchBooks } from './books'
import type { Deps } from './deps'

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
