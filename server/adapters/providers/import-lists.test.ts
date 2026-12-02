import { describe, expect, it } from 'vitest'
import { createImportListFetcher } from './import-lists'

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return handler(String(input), init)
  }) as typeof fetch
  return { fetcher, calls }
}

const poster = (slug: string) =>
  `<div data-component-class="LazyPoster" data-item-slug="${slug}" data-item-link="/film/${slug}/"></div>`

describe('import list fetcher', () => {
  it('reads every page of a Letterboxd list', async () => {
    const { fetcher, calls } = stubFetch((url) => {
      if (url === 'https://letterboxd.com/official/list/top/')
        return new Response(
          `<meta property="og:title" content="Letterboxd&#039;s Top 500 Films">${poster('harakiri')}${poster('harakiri')}<a href="/official/list/top/page/2/">2</a>`,
        )
      if (url === 'https://letterboxd.com/official/list/top/page/2/') return new Response(poster('parasite-2019'))
      return new Response('', { status: 404 })
    })
    await expect(createImportListFetcher(fetcher).fetch('letterboxd', 'official/top')).resolves.toEqual({
      title: "Letterboxd's Top 500 Films",
      entries: [
        { type: 'letterboxd', slug: 'harakiri' },
        { type: 'letterboxd', slug: 'parasite-2019' },
      ],
    })
    expect(calls).toHaveLength(2)
  })

  it('reads a Letterboxd watchlist', async () => {
    const { fetcher, calls } = stubFetch(() => new Response(poster('dune-part-two')))
    const list = await createImportListFetcher(fetcher).fetch('letterboxd', 'dave/watchlist')
    expect(calls[0]?.url).toBe('https://letterboxd.com/dave/watchlist/')
    expect(list).toEqual({ title: 'dave/watchlist', entries: [{ type: 'letterboxd', slug: 'dune-part-two' }] })
  })

  it('finds the TMDB title a Letterboxd film page links to', async () => {
    const { fetcher } = stubFetch((url) =>
      url.endsWith('/film/harakiri/')
        ? new Response('<body data-tmdb-type="movie" data-tmdb-id="14537">')
        : url.endsWith('/film/twin-peaks/')
          ? new Response('<body data-tmdb-type="tv" data-tmdb-id="1920">')
          : new Response('<body>'),
    )
    const lists = createImportListFetcher(fetcher)
    await expect(lists.resolveLetterboxdFilm('harakiri')).resolves.toEqual({ kind: 'movie', tmdbId: 14537 })
    await expect(lists.resolveLetterboxdFilm('twin-peaks')).resolves.toEqual({ kind: 'tv', tmdbId: 1920 })
    await expect(lists.resolveLetterboxdFilm('no-tmdb')).resolves.toBeNull()
  })

  it('reads an IMDb list page by page', async () => {
    const pages = [
      {
        name: { originalText: 'Top 100' },
        items: {
          edges: [{ node: { item: { id: 'tt0068646' } } }, { node: { item: {} } }],
          pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
        },
      },
      {
        name: { originalText: 'Top 100' },
        items: { edges: [{ node: { item: { id: 'tt0111161' } } }], pageInfo: { hasNextPage: false } },
      },
    ]
    const { fetcher, calls } = stubFetch(() => Response.json({ data: { list: pages.shift() } }))
    await expect(createImportListFetcher(fetcher).fetch('imdb', 'ls055592025')).resolves.toEqual({
      title: 'Top 100',
      entries: [
        { type: 'imdb', imdbId: 'tt0068646' },
        { type: 'imdb', imdbId: 'tt0111161' },
      ],
    })
    expect(JSON.parse(calls[1]?.init?.body as string).variables).toEqual({
      id: 'ls055592025',
      first: 250,
      after: 'cursor-1',
    })
  })

  it('reports an IMDb list that is missing or private', async () => {
    const { fetcher } = stubFetch(() => Response.json({ data: { list: null } }))
    await expect(createImportListFetcher(fetcher).fetch('imdb', 'ls1')).rejects.toThrow('not found')
  })

  it('reads an MDBList list and its name', async () => {
    const { fetcher } = stubFetch((url) =>
      url.endsWith('/json')
        ? Response.json([
            { id: 803796, mediatype: 'movie' },
            { id: 1399, mediatype: 'show' },
            { id: 1, mediatype: 'person' },
          ])
        : new Response('<meta property="og:title" content="Top Watched &gt;60, a list by Linas Purinis">'),
    )
    await expect(createImportListFetcher(fetcher).fetch('mdblist', 'linas/top')).resolves.toEqual({
      title: 'Top Watched >60',
      entries: [
        { type: 'tmdb', kind: 'movie', tmdbId: 803796 },
        { type: 'tmdb', kind: 'tv', tmdbId: 1399 },
      ],
    })
  })

  it('says when a list is not public or cannot be read', async () => {
    const missing = createImportListFetcher(stubFetch(() => new Response('', { status: 404 })).fetcher)
    await expect(missing.fetch('mdblist', 'a/b')).rejects.toThrow('Is it public?')
    const blocked = createImportListFetcher(stubFetch(() => new Response('', { status: 403 })).fetcher)
    await expect(blocked.fetch('letterboxd', 'a/b')).rejects.toThrow('could not be read (403)')
    const odd = createImportListFetcher(stubFetch(() => Response.json({ not: 'a list' })).fetcher)
    await expect(odd.fetch('mdblist', 'a/b')).rejects.toThrow('could not be read')
  })
})
