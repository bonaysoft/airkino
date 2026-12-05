import { describe, expect, it, vi } from 'vitest'
import { createAirMetaMusicSearch } from './airmeta-music-search'

const origin = 'https://airmeta.test'
const thumb = 'https://cdn.test/art.jpg'
const fallback = 'https://covers.test/front.jpg'
const artist = { mbid: 'artist', name: 'Artist' }
const album = { releaseGroup: 'album', title: 'Album', year: '2002' }
const pagination = { page: 2, total: 31, totalPages: 2 }

describe('AirMeta composed music search', () => {
  it('uses the composed page and artwork once per group [spec: music/search-artists-songs]', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              ...album,
              artists: [artist],
              artist: 'Artist',
              firstReleaseDate: '2002-03-07',
              primaryType: 'album',
              imageUrl: null,
              thumbnailUrl: null,
              fallbackImageUrl: fallback,
            },
          ],
          pagination,
          degraded: true,
        }),
      )
      .mockResolvedValueOnce(Response.json({ items: [{ ...artist, imageUrl: thumb, thumbnailUrl: null }] }))
      .mockResolvedValueOnce(
        Response.json({
          degraded: true,
          items: [
            { recording: 'a', title: 'Song', artists: [artist], length: 123, album, thumbnailUrl: thumb },
            { recording: 'b', title: 'Loose song', artists: [], album: null, fallbackImageUrl: null },
          ],
        }),
      )
    const search = createAirMetaMusicSearch(origin, fetch)
    expect(
      await search.albums(
        { artist: 'Artist', genre: 'jazz', page: 2, pageSize: 20 },
        { signal: new AbortController().signal },
      ),
    ).toMatchObject({
      results: [
        {
          mediaKey: 'musicbrainz:release-group:album',
          artists: [{ id: 'artist', name: 'Artist' }],
          releaseDate: '2002-03-07',
          releaseYear: '2002',
          primaryType: 'album',
          coverArt: { frontUrl: fallback, frontThumbnailUrl: fallback },
        },
      ],
      page: 2,
      totalResults: 31,
      totalPages: 2,
      degraded: true,
    })
    expect(await search.artists('Artist')).toMatchObject({
      items: [{ mediaKey: 'musicbrainz:artist:artist', photoUrl: thumb }],
    })
    expect(await search.songs('Song')).toMatchObject({
      degraded: true,
      items: [
        {
          mediaKey: 'musicbrainz:recording:a',
          durationMs: 123,
          artists: ['Artist'],
          album: { mediaKey: 'musicbrainz:release-group:album', releaseYear: '2002' },
          coverUrl: thumb,
        },
        { album: null, coverUrl: null },
      ],
    })
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([
      `${origin}/v1/search/albums?page=2&pageSize=20&artist=Artist&genre=jazz`,
      `${origin}/v1/search/artists?q=Artist&pageSize=20`,
      `${origin}/v1/search/songs?q=Song&pageSize=20`,
    ])
  })

  it('passes through a 429 without retrying and maps other unsuccessful responses', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '19' } }))
      .mockResolvedValueOnce(new Response('unavailable', { status: 502 }))
      .mockResolvedValueOnce(new Response(null, { status: 422 }))
    const search = createAirMetaMusicSearch(undefined, fetch)
    await expect(search.songs('Song')).rejects.toMatchObject({ retryAfterSeconds: 19 })
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(search.artists('Artist')).rejects.toMatchObject({ status: 502, code: 'MUSIC_SEARCH_FAILED' })
    await expect(search.albums({ q: 'Album', page: 1, pageSize: 20 })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_SEARCH_QUERY',
    })
  })
})
