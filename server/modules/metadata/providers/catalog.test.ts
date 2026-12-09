import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmdbMediaProvider } from './tmdb'

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

describe('catalog provider boundaries', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('uses typed TMDB searches with real pagination and retains upstream ranks after filtering people', async () => {
    const requests: URL[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL) => {
        requests.push(input)
        if (input.pathname.includes('/genre/')) return json({ genres: [] })
        return json({
          page: 2,
          total_pages: 5,
          total_results: 81,
          results: [
            { id: 1, media_type: 'person', name: 'Person' },
            { id: 2, media_type: 'movie', title: 'Movie' },
          ],
        })
      }),
    )
    const page = await tmdbMediaProvider.chartPage(
      { baseUrl: 'https://api.themoviedb.org/3', auth: { apiKey: 'fixture' }, language: 'en-US' },
      { chart: 'trending', period: 'week', page: 2 },
    )
    expect(page.results).toHaveLength(1)
    expect(page.ranks).toEqual([22])
    expect(page.totalPages).toBe(5)
    expect(
      requests.some((url) => url.pathname === '/3/trending/all/week' && url.searchParams.get('page') === '2'),
    ).toBe(true)
    await tmdbMediaProvider.searchPage(
      { baseUrl: 'https://api.themoviedb.org/3', auth: { apiKey: 'fixture' }, language: 'en-US' },
      { query: 'A movie', page: 2, kind: 'movie' },
    )
    expect(
      requests.some(
        (url) =>
          url.pathname === '/3/search/movie' &&
          url.searchParams.get('query') === 'A movie' &&
          url.searchParams.get('page') === '2',
      ),
    ).toBe(true)
  })
})
