import { describe, expect, it, vi } from 'vitest'
import {
  createAirMetaMultiSearch,
  createAirMetaMusicAlbumBatch,
  createAirMetaMusicSearch,
} from './airmeta-music-search'
import { createMetadataCloud } from './metadata-cloud'

const origin = 'https://airmeta.test'
const thumb = 'https://cdn.test/art.jpg'
const fallback = 'https://covers.test/front.jpg'
const artist = { mbid: 'artist', name: 'Artist' }
const album = { releaseGroup: 'album', title: 'Album', year: '2002' }
const pagination = { page: 2, total: 31, totalPages: 2 }

describe('AirMeta composed music search', () => {
  it('uses the composed page and artwork once per group', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              ...album,
              releaseStatuses: ['Official'],
              names: [{ value: 'Another spelling', locale: 'en', primary: false, source: 'airmeta' }],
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
    const controller = new AbortController()
    expect(
      await search.albums({ artist: 'Artist', genre: 'jazz', page: 2, pageSize: 20 }, { signal: controller.signal }),
    ).toMatchObject({
      results: [
        {
          mediaKey: 'musicbrainz:release-group:album',
          provider: 'musicbrainz',
          resourceType: 'release-group',
          releaseStatuses: ['Official'],
          names: [{ value: 'Another spelling', locale: 'en', primary: false, source: 'airmeta' }],
          artist: 'Artist',
          artists: [{ id: 'artist', name: 'Artist', joinPhrase: '' }],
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
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ headers: { Accept: 'application/json' } })
    controller.abort()
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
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
      `${origin}/api/music/albums?page=2&pageSize=20&artistName=Artist&genre=jazz`,
      `${origin}/api/music/artists?q=Artist&pageSize=20`,
      `${origin}/api/music/recordings?q=Song&pageSize=20`,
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
    await expect(search.artists('Artist')).rejects.toMatchObject({
      message: 'Music search could not be read (502)',
      status: 502,
      code: 'MUSIC_SEARCH_FAILED',
    })
    await expect(search.albums({ q: 'Album', page: 1, pageSize: 20 })).rejects.toMatchObject({
      message: 'Invalid music search query.',
      status: 400,
      code: 'INVALID_SEARCH_QUERY',
    })
  })
})

describe('AirMeta composed multi search', () => {
  const bookItem = {
    work: 'OL1W',
    title: 'Dune',
    localizedTitle: null,
    authors: [{ id: 'OL1A', name: 'Frank Herbert' }],
    languages: ['eng'],
    firstPublishYear: 1965,
    coverUrl: 'https://covers.test/dune.jpg',
    isbns13: ['9780441172719'],
  }

  it('reads /api/search/multi once and maps albums, artists, recordings and books', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(
      Response.json({
        albums: {
          items: [
            {
              ...album,
              artists: [artist],
              artist: '',
              firstReleaseDate: null,
              primaryType: 'album',
              secondaryTypes: [],
              imageUrl: thumb,
              thumbnailUrl: null,
              fallbackImageUrl: fallback,
            },
          ],
          pagination,
          degraded: false,
        },
        artists: {
          items: [{ ...artist, type: null, country: null, disambiguation: null, imageUrl: thumb, thumbnailUrl: null }],
          pagination,
          degraded: true,
        },
        recordings: {
          items: [
            {
              recording: 'a',
              title: 'Song',
              artists: [artist],
              length: 123,
              disambiguation: null,
              album,
              imageUrl: null,
              thumbnailUrl: thumb,
              fallbackImageUrl: null,
            },
          ],
          pagination,
          degraded: false,
        },
        books: {
          items: [bookItem],
          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
          degraded: true,
        },
        degraded: true,
      }),
    )
    const multi = createAirMetaMultiSearch(origin, fetch)
    const result = await multi.search(
      { q: 'dune', pageSize: 20, language: 'zh-CN', exclude: ['douban', 'googlebooks'] },
      { signal: new AbortController().signal },
    )
    expect(result).toMatchObject({
      albums: {
        degraded: false,
        items: [
          {
            mediaKey: 'musicbrainz:release-group:album',
            artist: null,
            releaseYear: null,
            coverArt: { frontUrl: thumb, frontThumbnailUrl: thumb },
          },
        ],
      },
      artists: {
        degraded: true,
        items: [{ mediaKey: 'musicbrainz:artist:artist', photoUrl: thumb }],
      },
      songs: {
        degraded: false,
        items: [{ mediaKey: 'musicbrainz:recording:a', coverUrl: thumb }],
      },
      books: {
        degraded: true,
        items: [{ work: 'OL1W', title: 'Dune' }],
      },
      degraded: true,
    })
    expect(fetch.mock.calls.map(([url]) => url.href)).toEqual([
      `${origin}/api/search/multi?q=dune&pageSize=20&lang=zh-CN&exclude=douban%2Cgooglebooks`,
    ])
  })

  it('omits optional query parameters and rejects malformed book payloads or upstream failures', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          albums: { items: [], pagination, degraded: false },
          artists: { items: [], pagination, degraded: false },
          recordings: { items: [], pagination, degraded: false },
          books: { bad: true },
          degraded: false,
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '15' } }))
      .mockResolvedValueOnce(new Response(null, { status: 422 }))
      .mockResolvedValueOnce(new Response(null, { status: 502 }))
    const multi = createAirMetaMultiSearch(origin, fetch)
    await expect(multi.search({ q: 'dune', pageSize: 10 })).rejects.toMatchObject({
      message: 'Invalid multi search response.',
      status: 502,
      code: 'MUSIC_SEARCH_FAILED',
    })
    expect(fetch.mock.calls[0]?.[0].href).toBe(`${origin}/api/search/multi?q=dune&pageSize=10`)
    await expect(multi.search({ q: 'dune', pageSize: 10 })).rejects.toMatchObject({ retryAfterSeconds: 15 })
    await expect(multi.search({ q: 'dune', pageSize: 10 })).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_SEARCH_QUERY',
    })
    await expect(multi.search({ q: 'dune', pageSize: 10 })).rejects.toMatchObject({
      message: 'Music search could not be read (502)',
      status: 502,
      code: 'MUSIC_SEARCH_FAILED',
    })
  })
})

describe('AirMeta batched album search', () => {
  const page = (title: string) => ({
    items: [
      {
        releaseGroup: `group-${title}`,
        title,
        artists: [artist],
        artist: 'Artist',
        firstReleaseDate: '2002-03-07',
        primaryType: 'album',
        secondaryTypes: [],
        imageUrl: null,
        thumbnailUrl: null,
        fallbackImageUrl: null,
      },
    ],
    pagination: { page: 1, total: 1, totalPages: 1 },
    degraded: false,
  })
  const refusal = () =>
    Response.json(
      { type: `${origin}/problems/upstream-busy`, title: 'Upstream busy', status: 503 },
      {
        status: 503,
        headers: { 'Retry-After': '3' },
      },
    )
  it('reads twenty album searches per request and maps each answer as its own search does', async () => {
    const fetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const { requests } = JSON.parse(String(init?.body)) as { requests: { path: string }[] }
      return Response.json(
        {
          responses: requests.map(({ path }) => ({
            status: 200,
            etag: null,
            maxAge: 0,
            body: page(new URL(path, origin).searchParams.get('q') ?? ''),
          })),
        },
        { status: 201 },
      )
    })
    const cloud = createMetadataCloud(origin, fetch)
    const batch = createAirMetaMusicAlbumBatch(cloud, async () => {})
    const inputs = Array.from({ length: 25 }, (_, index) => ({
      q: `Album${index}`,
      artist: 'Artist',
      page: 1,
      pageSize: 10,
    }))

    const pages = await batch.albums(inputs)

    expect(fetch).toHaveBeenCalledTimes(2)
    const sent = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).requests as unknown[])
    expect([sent[0]?.length, sent[1]?.length]).toEqual([20, 5])
    expect(sent[0]?.[0]).toEqual({ path: '/api/music/albums?page=1&pageSize=10&q=Album0&artistName=Artist' })
    expect(pages.map((found) => found?.results[0]?.title)).toEqual(inputs.map(({ q }) => q))

    const single = createAirMetaMusicSearch(
      origin,
      vi.fn(async () => Response.json(page('Album0'))),
    )
    expect(await pages[0]).toEqual(await single.albums({ q: 'Album0', artist: 'Artist', page: 1, pageSize: 10 }))
  })

  it('retries a refused batch once after the wait it was given, and answers null only for what it could not read', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(refusal())
      .mockResolvedValueOnce(
        Response.json(
          {
            responses: [
              { status: 200, etag: null, maxAge: 0, body: page('One') },
              { status: 503, etag: null, maxAge: 0, body: { type: `${origin}/problems/upstream-busy` } },
            ],
          },
          { status: 201 },
        ),
      )
    const wait = vi.fn(async () => {})
    const batch = createAirMetaMusicAlbumBatch(createMetadataCloud(origin, fetch), wait)

    const pages = await batch.albums([
      { q: 'One', page: 1, pageSize: 10 },
      { q: 'Two', page: 1, pageSize: 10 },
    ])

    expect(wait.mock.calls).toEqual([[3000]])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(pages[0]?.results[0]?.title).toBe('One')
    expect(pages[1]).toBeNull()
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/api/lookup/batch-reads`,
      `${origin}/api/lookup/batch-reads`,
    ])
  })

  it('leaves every search unread when the batch is refused again, so the caller can read them one at a time', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(refusal())
    const wait = vi.fn(async () => {})
    const batch = createAirMetaMusicAlbumBatch(createMetadataCloud(origin, fetch), wait)

    await expect(
      batch.albums([
        { q: 'One', page: 1, pageSize: 10 },
        { q: 'Two', page: 1, pageSize: 10 },
      ]),
    ).resolves.toEqual([null, null])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledTimes(1)
  })
})
