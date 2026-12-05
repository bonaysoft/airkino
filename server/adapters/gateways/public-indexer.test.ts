import { afterEach, describe, expect, it, vi } from 'vitest'
import { subsPleaseIndexerGateway } from './subsplease'
import { torrentsCsvIndexerGateway } from './torrentscsv'
import { ytsIndexerGateway } from './yts'

const config = { endpoint: 'https://indexer.test', credentials: {}, options: {} }
const hash = 'a'.repeat(40)

afterEach(() => vi.unstubAllGlobals())

describe('public indexers', () => {
  it('uses IMDb IDs and flattens valid YTS movie variants', async () => {
    const fetch = vi.fn(async (_url: URL) =>
      Response.json({
        status: 'ok',
        data: {
          movies: [
            null,
            { title: 'Pending', year: 2025 },
            {
              title: 'A Film',
              year: 2025,
              imdb_code: 'tt1234567',
              url: 'https://yts.test/movies/a-film',
              torrents: [
                { hash: 'bad', quality: '720p' },
                {
                  hash: hash.toUpperCase(),
                  quality: '2160p',
                  type: 'bluray',
                  video_codec: 'x265',
                  size_bytes: 1_000_000,
                  seeds: 50,
                  peers: 5,
                  date_uploaded_unix: 1_767_225_600,
                  url: 'https://yts.test/torrent/download',
                },
              ],
            },
          ],
        },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const releases = await ytsIndexerGateway.search(config, {
      query: 'A Film 2025',
      kind: 'movie',
      imdbId: 'tt1234567',
    })

    expect(fetch.mock.calls[0]?.[0].searchParams.get('query_term')).toBe('tt1234567')
    expect(releases).toEqual([
      expect.objectContaining({
        title: 'A Film 2025 2160p BluRay x265 YTS',
        imdbId: 1234567,
        infoHash: hash,
        magnetUrl: `magnet:?xt=urn:btih:${hash}&dn=A%20Film%202025%202160p%20BluRay%20x265%20YTS`,
        downloadUrl: 'https://yts.test/torrent/download',
        infoUrl: 'https://yts.test/movies/a-film',
        seeders: 50,
        leechers: 5,
        size: 1_000_000,
        publishDate: '2026-01-01T00:00:00.000Z',
        categoryIds: [2045],
      }),
    ])
    expect(ytsIndexerGateway.matchesDownloadUrl(config, 'https://yts.test/torrent/download')).toBe(false)
    await expect(ytsIndexerGateway.resolveDownloadSource(config, '')).resolves.toBeNull()
  })

  it('searches TorrentsCSV by keyword and skips rows without a valid hash', async () => {
    const fetch = vi.fn(async (_url: URL) =>
      Response.json({
        torrents: [
          { name: 'bad hash', infohash: 'invalid' },
          {
            name: 'Public album FLAC',
            infohash: hash,
            size_bytes: 2_000_000,
            seeders: 10,
            leechers: 2,
            created_unix: 1_767_225_600,
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const releases = await torrentsCsvIndexerGateway.search(config, {
      query: 'Public album',
      searchType: 'audiosearch',
    })

    expect(fetch.mock.calls[0]?.[0].pathname).toBe('/service/search')
    expect(fetch.mock.calls[0]?.[0].searchParams.get('q')).toBe('Public album')
    expect(releases).toEqual([
      expect.objectContaining({
        title: 'Public album FLAC',
        infoHash: hash,
        seeders: 10,
        leechers: 2,
        size: 2_000_000,
        publishDate: '2026-01-01T00:00:00.000Z',
      }),
    ])
  })

  it('uses the show title to search SubsPlease and keeps upstream magnets and reported sizes', async () => {
    const magnet = `magnet:?xt=urn:btih:${hash}&dn=Example%20Anime%20-%2003%20%281080p%29&xl=800000`
    const base32Magnet = 'magnet:?xt=urn:btih:UZ53NBRC62PQOIRCBI6GW55E2SNZI6NX&tr=udp%3A%2F%2Ftracker.test'
    const fetch = vi.fn(async (_url: URL) =>
      Response.json({
        'Example Anime - 03': {
          release_date: 'Mon, 20 Jul 2026 09:05:00 +0000',
          page: 'example-anime',
          downloads: [
            { magnet, res: '1080' },
            { magnet: base32Magnet, res: '720' },
            { magnet: 'https://example.test/not-a-magnet', res: '720' },
          ],
        },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const releases = await subsPleaseIndexerGateway.search(config, { query: 'Example Anime S02E03', kind: 'tv' })

    expect(fetch.mock.calls[0]?.[0].searchParams.get('s')).toBe('Example Anime')
    expect(releases).toEqual([
      expect.objectContaining({
        title: 'Example Anime - 03 (1080p)',
        infoHash: hash,
        magnetUrl: magnet,
        size: 800_000,
        seeders: null,
        infoUrl: 'https://indexer.test/shows/example-anime/',
        categoryIds: [5070],
      }),
      expect.objectContaining({
        title: 'Example Anime - 03 (720p)',
        infoHash: 'a67bb68622f69f0722220a3c6b77a4d49b9479b7',
        magnetUrl: 'magnet:?xt=urn:btih:a67bb68622f69f0722220a3c6b77a4d49b9479b7&tr=udp%3A%2F%2Ftracker.test',
      }),
    ])
  })

  it('does not query a source for an incompatible search and accepts an empty SubsPlease response', async () => {
    const fetch = vi.fn(async () => Response.json([]))
    vi.stubGlobal('fetch', fetch)
    await expect(ytsIndexerGateway.search(config, { query: 'show', kind: 'tv' })).resolves.toEqual([])
    await expect(subsPleaseIndexerGateway.search(config, { query: 'film', categories: [2000] })).resolves.toEqual([])
    await expect(
      subsPleaseIndexerGateway.search(config, { query: 'songs', searchType: 'audiosearch' }),
    ).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    await expect(subsPleaseIndexerGateway.probe(config)).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('reports rate limits, invalid JSON and error-shaped data as failures', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response('<html>Unavailable</html>'))
      .mockResolvedValueOnce(Response.json({ message: 'Temporarily unavailable' }))
      .mockRejectedValueOnce(new Error('Connection closed'))
    vi.stubGlobal('fetch', fetch)
    await expect(ytsIndexerGateway.probe(config)).rejects.toThrow('429')
    await expect(torrentsCsvIndexerGateway.probe(config)).rejects.toThrow('invalid JSON')
    await expect(subsPleaseIndexerGateway.probe(config)).rejects.toThrow('invalid payload')
    await expect(ytsIndexerGateway.probe(config)).rejects.toThrow('search request failed')
  })
})
