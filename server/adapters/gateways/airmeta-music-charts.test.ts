import { describe, expect, it, vi } from 'vitest'
import { createAirMetaMusicCharts } from './airmeta-music-charts'

const origin = 'https://airmeta.test'
const imageUrl = 'https://cdn.test/artist.jpg'
const artist = {
  source: 'deezer',
  type: 'artist',
  id: '399',
  rank: 1,
  title: null,
  artist: 'Radiohead',
  imageUrl,
  musicbrainz: { artist: 'mbid', releaseGroup: null, recording: null },
}

describe('AirMeta charts', () => {
  it('reads the selected Deezer artist chart with its photos and links [spec: music/genre-artists-from-songs]', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        items: [artist, { ...artist, id: '400', artist: null, musicbrainz: null, imageUrl: null }],
        pagination: { page: 2, pageSize: 20, total: 25, totalPages: 2 },
      }),
    )
    const { deezer } = createAirMetaMusicCharts(origin, fetch)
    expect(await deezer.chart({ kind: 'artists', genreId: 152, page: 2, pageSize: 20 })).toMatchObject({
      results: [
        { title: 'Radiohead', artist: null, pageKey: 'musicbrainz:artist:mbid', thumbnailUrl: imageUrl },
        { title: '400', pageKey: 'deezer:artist:400', thumbnailUrl: null },
      ],
      page: 2,
      totalResults: 25,
      totalPages: 2,
    })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL('/v1/charts/deezer/artists?genre=152&page=2&pageSize=20', origin),
      expect.any(Object),
    )
  })

  it('reads Apple songs using the lowercase storefront and keeps the source ID when the recording is missing', async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        items: [
          {
            ...artist,
            source: 'applemusic',
            type: 'track',
            title: 'Creep',
            artist: 'Radiohead',
            imageUrl: 'https://cdn.test/100x100bb.jpg',
          },
        ],
        pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
      }),
    )
    const { appleMusic } = createAirMetaMusicCharts(origin, fetch)
    expect(await appleMusic.chart({ kind: 'songs', country: 'US', page: 1, pageSize: 50 })).toMatchObject({
      results: [{ pageKey: 'applemusic:track:399', thumbnailUrl: 'https://cdn.test/400x400bb.jpg' }],
    })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL('/v1/charts/applemusic/tracks?country=us&page=1&pageSize=50', origin),
      expect.any(Object),
    )
  })

  it('joins two upstream pages when an Airkino page needs more than 50 rows', async () => {
    const fetch = vi.fn(async (url: URL) => {
      const page = Number(url.searchParams.get('page'))
      return Response.json({
        items: Array.from({ length: 50 }, (_, index) => ({ ...artist, id: String((page - 1) * 50 + index + 1) })),
        pagination: { page, pageSize: 50, total: 100, totalPages: 2 },
      })
    })
    const { deezer } = createAirMetaMusicCharts(origin, fetch as typeof globalThis.fetch)
    const first = await deezer.chart({ kind: 'artists', genreId: 0, page: 1, pageSize: 60 })
    const second = await deezer.chart({ kind: 'artists', genreId: 0, page: 2, pageSize: 60 })
    expect(first.results).toHaveLength(60)
    expect(first.results.at(-1)?.mediaKey).toBe('deezer:artist:60')
    expect(second.results).toHaveLength(40)
    expect(second.results[0]?.mediaKey).toBe('deezer:artist:61')
    expect(second.totalPages).toBe(2)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('maps Apple album names and Deezer placeholders', async () => {
    const fetch = vi.fn(async (url: URL) => {
      const source = url.pathname.split('/')[3]
      return Response.json({
        items: [
          { ...artist, source, type: 'album', title: 'Album - EP', imageUrl: 'https://cdn.test/images/cover//500.jpg' },
        ],
        pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
      })
    })
    const { appleMusic, deezer } = createAirMetaMusicCharts(undefined, fetch as typeof globalThis.fetch)
    expect(await appleMusic.chart({ kind: 'albums', country: 'us', page: 1, pageSize: 50 })).toMatchObject({
      results: [{ title: 'Album', releaseType: 'ep', imageUrl: null }],
    })
    expect(await deezer.newReleases({ page: 1, pageSize: 50 })).toMatchObject({
      results: [{ title: 'Album - EP', releaseType: 'album', imageUrl: null }],
    })
  })

  it('reports unsuccessful chart reads as provider errors', async () => {
    const fetch = vi.fn(async () => new Response('unavailable', { status: 503 }))
    const { deezer, appleMusic } = createAirMetaMusicCharts(origin, fetch)
    await expect(deezer.newReleases({ page: 1, pageSize: 50 })).rejects.toMatchObject({ code: 'DEEZER_FAILED' })
    await expect(appleMusic.chart({ kind: 'albums', country: 'ca', page: 1, pageSize: 50 })).rejects.toMatchObject({
      code: 'APPLE_MUSIC_FAILED',
    })
  })

  it('uses the composed editorial chart and preserves AirMeta Retry-After', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '37' } }))
    const { deezer } = createAirMetaMusicCharts(origin, fetch)
    await expect(deezer.newReleases({ page: 1, pageSize: 50 })).rejects.toMatchObject({ retryAfterSeconds: 37 })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      new URL('/v1/charts/deezer/new-releases?genre=0&page=1&pageSize=50', origin),
      expect.any(Object),
    )
  })
})
