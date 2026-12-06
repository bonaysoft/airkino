import { afterEach, describe, expect, it, vi } from 'vitest'
import { knabenIndexerGateway, searchKnaben } from './knaben'

describe('knabenIndexerGateway', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts a Knaben v1 search payload and normalizes hits into IndexerSearchItem records', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        hits: [
          {
            id: 'hit-1',
            title: 'Dune.Part.Two.2024.2160p.WEB-DL',
            hash: 'ABCDEF1234567890ABCDEF1234567890ABCDEF12',
            magnetUrl: 'magnet:?xt=urn:btih:abcdef1234567890abcdef1234567890abcdef12',
            link: 'https://tracker.test/dune.torrent',
            details: 'https://tracker.test/details/1',
            bytes: 12_345_678,
            seeders: 120,
            peers: 15,
            date: '2026-06-01T00:00:00Z',
            tracker: '1337x',
            category: 'Movies',
            categoryId: [3000000],
          },
          {
            title: 'Dune.2021.1080p',
            infoHash: '0123456789ABCDEF0123456789ABCDEF01234567',
            bytes: 4_000_000,
            seeders: 40,
            peers: 5,
            category: ['Movies', 'HD'],
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)

    const items = await knabenIndexerGateway.search(
      { endpoint: 'https://api.knaben.org/v1', credentials: {}, options: {} },
      { query: 'Dune', searchType: 'search', categories: [2000, 2040] },
    )

    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.knaben.org/v1')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      query: 'Dune',
      search_field: 'title',
      order_by: 'seeders',
      order_direction: 'desc',
      size: 50,
      hide_unsafe: true,
      hide_xxx: true,
      categories: [3000000],
    })

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      id: 'hit-1',
      title: 'Dune.Part.Two.2024.2160p.WEB-DL',
      indexer: 'Knaben (1337x)',
      size: 12_345_678,
      seeders: 120,
      leechers: 15,
      protocol: 'torrent',
      infoHash: 'abcdef1234567890abcdef1234567890abcdef12',
      magnetUrl: 'magnet:?xt=urn:btih:abcdef1234567890abcdef1234567890abcdef12',
      downloadUrl: 'https://tracker.test/dune.torrent',
      infoUrl: 'https://tracker.test/details/1',
      categories: ['Movies'],
      categoryIds: [3000000],
    })
    expect(items[1]).toMatchObject({
      indexer: 'Knaben',
      infoHash: '0123456789abcdef0123456789abcdef01234567',
      magnetUrl: 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Dune.2021.1080p',
      categories: ['Movies', 'HD'],
    })
  })

  it('maps audio, audiobook, book, and tv categories', async () => {
    const fetch = vi.fn(async () => Response.json({ hits: [] }))
    vi.stubGlobal('fetch', fetch)

    await searchKnaben('https://api.knaben.org/v1', { query: 'Album', searchType: 'audiosearch', categories: [3000] })
    await searchKnaben('https://api.knaben.org/v1', {
      query: 'Audiobook',
      searchType: 'audiosearch',
      categories: [3030],
    })
    await searchKnaben('https://api.knaben.org/v1', { query: 'Novel', searchType: 'booksearch', categories: [7020] })
    await searchKnaben('https://api.knaben.org/v1', { query: 'Series', searchType: 'search', categories: [5000] })

    const bodies = fetch.mock.calls.map((call) =>
      JSON.parse(String((call as unknown as [string, RequestInit])[1].body)),
    )
    expect(bodies[0].categories).toEqual([1000000])
    expect(bodies[1].categories).toEqual([1002000])
    expect(bodies[2].categories).toEqual([9000000])
    expect(bodies[3].categories).toEqual([2000000])
  })

  it('throws IndexerSearchError on 429 rate limiting, upstream failures, and invalid payloads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 429 })),
    )
    await expect(searchKnaben('https://api.knaben.org/v1', { query: 'Dune' })).rejects.toThrow(
      'Knaben search rate limited: 429',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503 })),
    )
    await expect(searchKnaben('https://api.knaben.org/v1', { query: 'Dune' })).rejects.toThrow(
      'Knaben search failed: 503',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not-json', { status: 200 })),
    )
    await expect(searchKnaben('https://api.knaben.org/v1', { query: 'Dune' })).rejects.toThrow(
      'Knaben search returned invalid JSON.',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ invalid: true })),
    )
    await expect(searchKnaben('https://api.knaben.org/v1', { query: 'Dune' })).rejects.toThrow(
      'Knaben search returned an invalid payload.',
    )

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new Error('network down'))),
    )
    await expect(searchKnaben('https://api.knaben.org/v1', { query: 'Dune' })).rejects.toThrow(
      'Knaben search request failed.',
    )
  })

  it('probes Knaben health and reports non-proxy download behavior', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ hits: [] })),
    )
    await expect(
      knabenIndexerGateway.probe({ endpoint: 'https://api.knaben.org/v1', credentials: {}, options: {} }),
    ).resolves.toBeUndefined()

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 429 })),
    )
    await expect(
      knabenIndexerGateway.probe({ endpoint: 'https://api.knaben.org/v1', credentials: {}, options: {} }),
    ).rejects.toThrow('Knaben request rate limited (429).')

    expect(
      knabenIndexerGateway.matchesDownloadUrl(
        { endpoint: 'https://api.knaben.org/v1', credentials: {}, options: {} },
        'https://tracker.test/file.torrent',
      ),
    ).toBe(false)
    await expect(
      knabenIndexerGateway.resolveDownloadSource(
        { endpoint: 'https://api.knaben.org/v1', credentials: {}, options: {} },
        'https://tracker.test/file.torrent',
      ),
    ).resolves.toBeNull()
  })
})
