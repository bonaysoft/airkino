import { afterEach, describe, expect, it, vi } from 'vitest'
import { discoverBooks, getBookDetails, openLibraryBookProvider, searchBooks } from './books'

const openLibrary = { baseUrl: 'https://openlibrary.org', language: 'en-US' }

describe('Open Library book provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps work search identity independent of the editions and ISBNs it includes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          numFound: 1,
          docs: [
            {
              key: '/works/OL45883W',
              title: "Harry Potter and the Philosopher's Stone",
              author_name: ['J. K. Rowling'],
              author_key: ['OL23919A'],
              language: ['eng', 'fre'],
              first_publish_year: 1997,
              cover_i: 10521270,
              isbn: ['978-0-7475-3269-9', '0747532699'],
              edition_key: ['/books/OL7353617M', 'bad-key'],
              alternative_title: ['Harry Potter 1'],
            },
          ],
        }),
      ),
    )

    const page = await searchBooks('harry potter rowling')

    expect(page.results).toEqual([
      {
        mediaKey: 'openlibrary:work:OL45883W',
        title: "Harry Potter and the Philosopher's Stone",
        authors: ['J. K. Rowling'],
        authorRefs: [{ name: 'J. K. Rowling', id: 'OL23919A' }],
        languages: ['eng', 'fre'],
        firstPublishYear: 1997,
        coverUrl: 'https://covers.openlibrary.org/b/id/10521270-M.jpg',
        isbnCandidates: ['9780747532699', '0747532699'],
        editionKeys: ['OL7353617M'],
        aliases: ['Harry Potter 1'],
      },
    ])
  })

  it('normalizes trending works as book search items', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          works: [
            {
              key: '/works/OL45883W',
              title: 'Matilda',
              author_name: ['Roald Dahl'],
              language: ['eng'],
              first_publish_year: 1988,
              cover_i: 8739161,
              edition_key: ['OL7353617M'],
            },
          ],
        }),
      ),
    )

    const page = await discoverBooks({ mode: 'trending', period: 'daily', page: 1, pageSize: 20 })

    expect(page.results).toEqual([
      expect.objectContaining({
        mediaKey: 'openlibrary:work:OL45883W',
        title: 'Matilda',
        authors: ['Roald Dahl'],
        coverUrl: 'https://covers.openlibrary.org/b/id/8739161-M.jpg',
      }),
    ])
  })

  it("lists an author's works by name, the most-edited first", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        numFound: 1,
        docs: [{ key: '/works/OL1W', title: 'The Dark Forest', author_name: ['Liu Cixin'], first_publish_year: 2008 }],
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const page = await discoverBooks({ mode: 'author', author: 'Liu Cixin', period: 'weekly', page: 2, pageSize: 12 })

    const url = new URL(String(fetchMock.mock.calls[0][0]))
    expect(url.pathname).toBe('/search.json')
    expect(url.searchParams.get('author')).toBe('Liu Cixin')
    expect(url.searchParams.get('sort')).toBe('editions')
    expect(url.searchParams.get('q')).toBeNull()
    expect(url.searchParams.get('page')).toBe('2')
    expect(page.results.map((item) => item.mediaKey)).toEqual(['openlibrary:work:OL1W'])
    expect(page.totalResults).toBe(1)
  })

  it('loads ISBN details from edition and work responses', async () => {
    stubOpenLibrary({
      '/isbn/9780140328721.json': {
        key: '/books/OL7353617M',
        title: 'Matilda',
        other_titles: ['Matilda, or, The Child Genius'],
        authors: [{ key: '/authors/OL34184A' }],
        works: [{ key: '/works/OL45883W' }],
        isbn_13: ['978-0140328721'],
        languages: [{ key: '/languages/eng' }],
        covers: [],
        publish_date: '1988',
      },
      '/works/OL45883W.json': {
        key: '/works/OL45883W',
        title: 'Matilda',
        other_titles: ['Matilda the Reader'],
        description: { value: 'A clever child loves books.' },
        covers: [8739161],
        first_publish_date: '1988',
      },
      '/authors/OL34184A.json': { name: 'Roald Dahl' },
      '/works/OL45883W/editions.json?limit=20': {
        entries: [
          {
            key: '/books/OL7353617M',
            title: 'Matilda',
            isbn_13: ['9780140328721'],
            languages: [{ key: '/languages/eng' }],
            publish_date: '1988',
          },
        ],
      },
    })

    const item = await getBookDetails('isbn:book:978-0140328721')

    expect(item.mediaKey).toBe('isbn:book:9780140328721')
    expect(item.title).toBe('Matilda')
    expect(item.authors).toEqual(['Roald Dahl'])
    expect(item.languages).toEqual(['eng'])
    expect(item.firstPublishYear).toBe(1988)
    expect(item.description).toBe('A clever child loves books.')
    expect(item.aliases).toEqual(['Matilda the Reader', 'Matilda, or, The Child Genius'])
    expect(item.covers).toHaveLength(3)
    expect(item.workKey).toBe('openlibrary:work:OL45883W')
    expect(item.editionKey).toBe('openlibrary:edition:OL7353617M')
    expect(item.editions[0]).toMatchObject({
      mediaKey: 'openlibrary:edition:OL7353617M',
      isbnCandidates: ['9780140328721'],
    })
  })

  it('loads sparse work details with stable empty arrays', async () => {
    stubOpenLibrary({
      '/works/OL1W.json': {
        key: '/works/OL1W',
        title: 'Sparse Book',
      },
      '/works/OL1W/editions.json?limit=20': {
        entries: [],
      },
    })

    const item = await getBookDetails('openlibrary:work:OL1W')

    expect(item).toMatchObject({
      mediaKey: 'openlibrary:work:OL1W',
      title: 'Sparse Book',
      authors: [],
      languages: [],
      firstPublishYear: null,
      coverUrl: null,
      isbnCandidates: [],
      editionKeys: [],
      aliases: [],
      description: null,
      covers: [],
      workKey: 'openlibrary:work:OL1W',
      editionKey: null,
      editions: [],
    })
  })

  it('loads edition details by Open Library edition key', async () => {
    stubOpenLibrary({
      '/books/OL2M.json': {
        key: '/books/OL2M',
        title: 'Edition Title',
        authors: [{ key: '/authors/OL2A' }],
        isbn_10: ['0-123456-47-9'],
      },
      '/authors/OL2A.json': { name: 'Edition Author' },
    })

    const item = await getBookDetails('openlibrary:edition:OL2M')

    expect(item.mediaKey).toBe('openlibrary:edition:OL2M')
    expect(item.authors).toEqual(['Edition Author'])
    expect(item.isbnCandidates).toEqual(['0123456479'])
  })

  it('fails malformed media keys before calling Open Library', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    await expect(getBookDetails('tmdb:movie:550')).rejects.toMatchObject({ status: 400 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('surfaces Open Library non-2xx responses as upstream errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('bad gateway', { status: 503 })))

    await expect(searchBooks('broken')).rejects.toMatchObject({
      status: 502,
      message: 'Open Library request failed: 503',
    })
  })

  it('reads covers and authors from a subject listing, which names them cover_id and authors', async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        work_count: 2,
        works: [
          {
            key: '/works/OL138052W',
            title: "Alice's Adventures in Wonderland",
            cover_id: 10527843,
            authors: [{ key: '/authors/OL22098A', name: 'Lewis Carroll' }, {}],
            first_publish_year: 1865,
          },
          { key: '/works/OL1W', title: 'No cover', cover_id: null },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)

    const page = await discoverBooks({
      mode: 'subject',
      subject: 'science_fiction',
      page: 1,
      pageSize: 20,
      period: 'daily',
    })

    expect(String(fetch.mock.calls[0][0])).toContain('/subjects/science_fiction.json')
    expect(page.results[0]).toMatchObject({
      mediaKey: 'openlibrary:work:OL138052W',
      authors: ['Lewis Carroll'],
      authorRefs: [{ name: 'Lewis Carroll', id: 'OL22098A' }],
      firstPublishYear: 1865,
      coverUrl: 'https://covers.openlibrary.org/b/id/10527843-M.jpg',
    })
    expect(page.results[1]).toMatchObject({ authors: [], coverUrl: null, firstPublishYear: null })
  })

  it('rejects incomplete pagination instead of publishing invented book totals', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ docs: [] })))
    await expect(searchBooks('book')).rejects.toMatchObject({ status: 502 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ works: {} })))
    await expect(
      discoverBooks({ mode: 'subject', subject: 'fiction', page: 1, pageSize: 20, period: 'daily' }),
    ).rejects.toMatchObject({ status: 502 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ works: [], work_count: -1 })))
    await expect(
      discoverBooks({ mode: 'subject', subject: 'fiction', page: 1, pageSize: 20, period: 'daily' }),
    ).rejects.toMatchObject({ status: 502 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ entries: [], size: -1 })))
    await expect(openLibraryBookProvider.editions(openLibrary, 'openlibrary:work:OL1W', 1, 20)).rejects.toMatchObject({
      status: 502,
    })
    await expect(
      openLibraryBookProvider.editions(openLibrary, 'openlibrary:edition:OL1M', 1, 20),
    ).rejects.toMatchObject({
      status: 400,
    })
  })

  it('maps Open Library 404 responses to not found errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not found', { status: 404 })))

    await expect(getBookDetails('openlibrary:work:OL999W')).rejects.toMatchObject({
      status: 404,
      message: 'Book not found in Open Library.',
    })
  })

  it('treats enrichment 404 responses as upstream errors', async () => {
    stubOpenLibrary({
      '/books/OL2M.json': {
        key: '/books/OL2M',
        title: 'Edition Title',
        authors: [{ key: '/authors/OL404A' }],
      },
      '/authors/OL404A.json': new Response('not found', { status: 404 }),
    })

    await expect(getBookDetails('openlibrary:edition:OL2M')).rejects.toMatchObject({
      status: 502,
      message: 'Open Library request failed: 404',
    })
  })

  it('surfaces invalid Open Library search documents as upstream errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ docs: {} })))

    await expect(searchBooks('broken')).rejects.toMatchObject({
      status: 502,
      message: 'Open Library search response has invalid docs.',
    })
  })

  it('surfaces invalid Open Library JSON as upstream errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })))

    await expect(searchBooks('broken')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('Open Library returned invalid JSON'),
    })
  })
})

describe('Open Library source target', () => {
  it('reads search, discovery, details and the probe through the base URL it is given', async () => {
    const mirror = { baseUrl: 'https://metadata.airkino.test/v1/openlibrary', language: 'en-US' }
    const requested: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string) => {
        const url = new URL(input.toString())
        requested.push(url.pathname)
        if (url.pathname.endsWith('/search.json')) return jsonResponse({ docs: [], numFound: 0 })
        if (url.pathname.endsWith('/trending/daily.json')) return jsonResponse({ works: [] })
        if (url.pathname.endsWith('/works/OL1W.json')) return jsonResponse({ key: '/works/OL1W', title: 'Mirror Book' })
        if (url.pathname.endsWith('/works/OL1W/editions.json')) return jsonResponse({ entries: [], size: 0 })
        throw new Error(`Unexpected URL ${url}`)
      }),
    )

    await openLibraryBookProvider.search(mirror, 'dune', 1, 20)
    await openLibraryBookProvider.discover(mirror, { mode: 'trending', period: 'daily', page: 1, pageSize: 20 })
    await expect(openLibraryBookProvider.details(mirror, 'openlibrary:work:OL1W')).resolves.toMatchObject({
      title: 'Mirror Book',
    })
    await openLibraryBookProvider.probe(mirror)
    expect(requested.every((path) => path.startsWith('/v1/openlibrary/'))).toBe(true)
    expect(requested).toContain('/v1/openlibrary/works/OL1W/editions.json')
  })
})

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), { status: 200 })
}

function stubOpenLibrary(payloads: Record<string, unknown | Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: URL | string) => {
      const url = new URL(input.toString())
      const key = `${url.pathname}${url.search}`
      if (key in payloads) {
        const payload = payloads[key]
        return Promise.resolve(payload instanceof Response ? payload : jsonResponse(payload))
      }
      throw new Error(`Unexpected Open Library URL: ${key}`)
    }),
  )
}

describe('Open Library authors', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads an author with their photo, life years and Wikidata item [spec: books/author-page]', async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        key: '/authors/OL31353A',
        name: 'Ursula K. Le Guin',
        personal_name: 'Ursula Kroeber Le Guin',
        alternate_names: ['Ursula LeGuin', 'Ursula K. Le Guin'],
        birth_date: '21 October 1929',
        death_date: '22 January 2018',
        bio: { type: '/type/text', value: 'American author.' },
        photos: [-1, 6283937],
        remote_ids: { wikidata: 'Q181659' },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    await expect(openLibraryBookProvider.author(openLibrary, 'OL31353A')).resolves.toEqual({
      id: 'OL31353A',
      name: 'Ursula K. Le Guin',
      alternateNames: ['Ursula Kroeber Le Guin', 'Ursula LeGuin'],
      birthYear: 1929,
      deathYear: 2018,
      bio: 'American author.',
      photoUrl: 'https://covers.openlibrary.org/a/id/6283937-L.jpg',
      wikidataId: 'Q181659',
    })
    expect(fetch.mock.calls[0][0]).toBe('https://openlibrary.org/authors/OL31353A.json')
  })

  it("reads an author's works by their id, the most-edited first, each crediting its authors by id [spec: books/author-by-id]", async () => {
    const fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        numFound: 1,
        docs: [
          {
            key: '/works/OL59798W',
            title: 'A Wizard of Earthsea',
            author_name: ['Ursula K. Le Guin', 'Ruth Robbins'],
            author_key: ['OL31353A', 'OL2A'],
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const page = await openLibraryBookProvider.authorWorks(openLibrary, 'OL31353A', 2, 12)
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.pathname).toBe('/search.json')
    expect(url.searchParams.get('q')).toBe('author_key:OL31353A')
    expect(url.searchParams.get('sort')).toBe('editions')
    expect(url.searchParams.get('page')).toBe('2')
    expect(page.results[0].authorRefs).toEqual([
      { name: 'Ursula K. Le Guin', id: 'OL31353A' },
      { name: 'Ruth Robbins', id: 'OL2A' },
    ])

    // A followed author's works are read with the latest first publish date first.
    fetch.mockResolvedValueOnce(jsonResponse({ numFound: 0, docs: [] }))
    await openLibraryBookProvider.authorWorks(openLibrary, 'OL31353A', 1, 100, 'newest')
    expect(new URL(fetch.mock.calls[1][0]).searchParams.get('sort')).toBe('new')
  })
})
