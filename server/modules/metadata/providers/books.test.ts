import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOpenLibraryBookProvider } from './books'

const source = { baseUrl: 'https://openlibrary.test', language: 'en-US' }
const key = 'openlibrary:edition:OL1M'

describe('legacy Open Library editions', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('preserves a standalone edition and its work link', async () => {
    const fetcher = vi.fn(async (input: string | URL) => {
      const path = new URL(input).pathname
      if (path === '/books/OL1M.json')
        return Response.json({
          key: '/books/OL1M',
          title: 'An edition',
          works: [{ key: '/works/OL2W' }],
          authors: [{ key: '/authors/OL3A' }],
          isbn_13: ['9780140328721'],
          publish_date: '2001',
        })
      if (path === '/works/OL2W.json')
        return Response.json({ title: 'A work', description: 'Work description', subjects: ['Fiction'] })
      if (path === '/authors/OL3A.json') return Response.json({ name: 'Author' })
      return Response.json({ entries: [] })
    })
    vi.stubGlobal('fetch', fetcher)
    await expect(createOpenLibraryBookProvider().details(source, key)).resolves.toMatchObject({
      title: 'An edition',
      editionKey: key,
      workKey: 'openlibrary:work:OL2W',
      authors: ['Author'],
      isbnCandidates: ['9780140328721'],
      firstPublishYear: 2001,
      description: 'Work description',
    })
    expect(fetcher.mock.calls.map(([input]) => new URL(input).origin)).toEqual(Array(4).fill(source.baseUrl))
  })

  it('rejects non-edition keys before reading Open Library', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    await expect(createOpenLibraryBookProvider().details(source, 'openlibrary:work:OL2W')).rejects.toMatchObject({
      status: 400,
    })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('checks a configured source with a one-row search', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ docs: [] }))
      .mockResolvedValueOnce(Response.json({}))
    vi.stubGlobal('fetch', fetcher)
    const provider = createOpenLibraryBookProvider()
    await expect(provider.probe(source)).resolves.toBeUndefined()
    expect(String(fetcher.mock.calls[0][0])).toBe('https://openlibrary.test/search.json?q=the&limit=1&fields=key')
    await expect(provider.probe(source)).rejects.toMatchObject({ status: 502 })
  })
})
