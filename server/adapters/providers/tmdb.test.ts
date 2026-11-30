import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmdbMediaProvider } from './tmdb'

afterEach(() => vi.unstubAllGlobals())

describe('TMDB request boundaries', () => {
  it('applies a timeout signal to metadata and genre requests', async () => {
    const fetch = vi.fn(async (input: string | URL, _init?: RequestInit) => {
      const url = input.toString()
      return Response.json(url.includes('/genre/') ? { genres: [] } : { results: [] })
    })
    vi.stubGlobal('fetch', fetch)

    await expect(tmdbMediaProvider.search({ apiKey: 'tmdb-key', language: 'en-US' }, 'Dune')).resolves.toEqual([])
    expect(fetch).toHaveBeenCalledTimes(3)
    for (const [, init] of fetch.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('applies a timeout signal to health probes in custom and managed modes', async () => {
    const fetch = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', fetch)

    await tmdbMediaProvider.probe({
      mode: 'custom',
      baseUrl: 'https://api.themoviedb.org/3',
      apiKey: 'tmdb-key',
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://api.themoviedb.org/3/configuration',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer tmdb-key' }),
        signal: expect.any(AbortSignal),
      }),
    )

    await tmdbMediaProvider.probe({
      mode: 'managed',
      baseUrl: 'https://cloud.zme.test/tmdb/3',
    })
    const [managedUrl, managedInit] = fetch.mock.calls[1] as unknown as [string, RequestInit]
    expect(managedUrl).toBe('https://cloud.zme.test/tmdb/3/configuration')
    expect((managedInit.headers as Record<string, string>).Authorization).toBeUndefined()

    await expect(tmdbMediaProvider.probe({ mode: 'managed', baseUrl: '' })).rejects.toThrow(
      'Managed TMDB endpoint is not configured.',
    )
  })

  it('routes managed mode metadata requests to the configured zme-cloud base URL without Authorization header', async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = input.toString()
      return Response.json(url.includes('/genre/') ? { genres: [] } : { results: [] })
    })
    vi.stubGlobal('fetch', fetch)

    await expect(
      tmdbMediaProvider.search(
        { mode: 'managed', baseUrl: 'https://cloud.zme.test/tmdb/3', language: 'en-US' },
        'Dune',
      ),
    ).resolves.toEqual([])
    expect(fetch).toHaveBeenCalledTimes(3)
    for (const [url, init] of fetch.mock.calls as unknown as Array<[URL, RequestInit]>) {
      expect(url.toString().startsWith('https://cloud.zme.test/tmdb/3/')).toBe(true)
      expect((init.headers as Record<string, string>).Authorization).toBeUndefined()
    }
  })

  it('rejects unsuccessful metadata responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503 })),
    )
    await expect(tmdbMediaProvider.search({ apiKey: 'tmdb-key', language: 'en-US' }, 'Dune')).rejects.toThrow(
      'TMDB request failed: 503',
    )
  })

  it('projects a distinct English translation from movie details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        if (input.toString().includes('/genre/')) return Response.json({ genres: [] })
        return Response.json({
          id: 1,
          title: '本地标题',
          original_title: '原始标题',
          original_language: 'zh',
          overview: '',
          release_date: '2024-01-01',
          translations: { translations: [{ iso_639_1: 'en', data: { title: 'English Title' } }] },
        })
      }),
    )

    await expect(
      tmdbMediaProvider.details({ apiKey: 'tmdb-key', language: 'zh-CN' }, 'movie', 1, 'US'),
    ).resolves.toMatchObject({
      originalTitle: '原始标题',
      englishTitle: 'English Title',
    })
  })

  it('supports managed baseUrl across catalog, chart, discovery, summary, season, and person endpoints', async () => {
    const fetch = vi.fn(async (input: string | URL) => {
      const url = input.toString()
      if (url.includes('/genre/')) return Response.json({ genres: [{ id: 18, name: 'Drama' }] })
      if (url.includes('/season/1')) {
        return Response.json({ id: 10, season_number: 1, name: 'Season 1', episodes: [] })
      }
      if (url.includes('/person/7')) {
        return Response.json({ id: 7, name: 'Actor Name', combined_credits: { cast: [] } })
      }
      if (url.includes('/movie/42')) {
        return Response.json({ id: 42, title: 'Answer', original_title: 'Answer', release_date: '2025-01-01' })
      }
      return Response.json({
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [{ id: 42, media_type: 'movie', title: 'Answer', release_date: '2025-01-01', genre_ids: [18] }],
      })
    })
    vi.stubGlobal('fetch', fetch)

    const managed = { mode: 'managed' as const, baseUrl: 'https://cloud.zme.test/tmdb/3', language: 'en-US' }
    await expect(
      tmdbMediaProvider.searchPage(managed, { query: 'Answer', page: 1, kind: 'movie' }),
    ).resolves.toMatchObject({
      page: 1,
    })
    await expect(
      tmdbMediaProvider.chartPage(managed, { chart: 'trending', period: 'day', page: 1 }),
    ).resolves.toMatchObject({ page: 1 })
    await expect(tmdbMediaProvider.trending(managed)).resolves.toHaveLength(1)
    await expect(tmdbMediaProvider.popular(managed, 'movie')).resolves.toHaveLength(1)
    await expect(tmdbMediaProvider.discover(managed, { kind: 'movie', page: 1 })).resolves.toMatchObject({ page: 1 })
    await expect(tmdbMediaProvider.summary(managed, 'movie', 42)).resolves.toMatchObject({ id: 42 })
    await expect(tmdbMediaProvider.season(managed, 9, 1)).resolves.toMatchObject({ seasonNumber: 1 })
    await expect(tmdbMediaProvider.personCredits(managed, 7)).resolves.toMatchObject({
      person: { id: 7, name: 'Actor Name' },
    })
    await expect(tmdbMediaProvider.probe({ mode: 'custom', baseUrl: 'https://api.themoviedb.org/3' })).rejects.toThrow(
      'TMDB API key is missing.',
    )
  })
})
