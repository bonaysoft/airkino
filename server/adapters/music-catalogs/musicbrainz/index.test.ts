import { afterEach, describe, expect, it, vi } from 'vitest'
import { discoverMusicAlbums, getMusicAlbumDetails, getMusicArtist, searchMusicAlbums } from '.'

const directMusic = {
  musicbrainz: { baseUrl: 'https://musicbrainz.org/ws/2', language: 'en-US' },
  coverArt: { baseUrl: 'https://coverartarchive.org', language: 'en-US' },
  listenBrainzBaseUrl: 'https://api.listenbrainz.org/1',
}
const releaseGroupMbid = 'f5093c06-23e3-404f-aeaa-40f72885ee3a'
const releaseMbid = '59211ea4-fb59-49dd-a69e-83d1666a1aa5'
const recordingMbid = '8f88cc68-4fe2-4f4d-9b0f-ff3d06dba042'

describe('music provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('searches MusicBrainz release groups as normalized music albums', async () => {
    const fetch = vi.fn().mockImplementation(() =>
      jsonResponse({
        'release-groups': [
          {
            id: releaseGroupMbid,
            title: 'Blue Train',
            'first-release-date': '1958-01',
            'primary-type': 'Album',
            'secondary-types': ['Compilation'],
            disambiguation: 'classic album',
            'artist-credit': [
              {
                name: 'John Coltrane',
                artist: { id: 'b625448e-bf4a-41c3-a421-72ad46cdb831', name: 'John Coltrane' },
              },
            ],
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)

    const page = await searchMusicAlbums(directMusic, { artist: 'John Coltrane', title: 'Blue Train' })

    expect(page.results).toEqual([
      {
        mediaKey: `musicbrainz:release-group:${releaseGroupMbid}`,
        provider: 'musicbrainz',
        resourceType: 'release-group',
        mbid: releaseGroupMbid,
        releaseGroupMbid,
        title: 'Blue Train',
        artist: 'John Coltrane',
        artists: [
          {
            id: 'b625448e-bf4a-41c3-a421-72ad46cdb831',
            name: 'John Coltrane',
            joinPhrase: '',
          },
        ],
        firstReleaseDate: '1958-01',
        releaseYear: '1958',
        releaseDate: '1958-01',
        country: null,
        primaryType: 'Album',
        secondaryTypes: ['Compilation'],
        disambiguation: 'classic album',
        scoreLabel: null,
        coverArt: {
          frontUrl: null,
          frontThumbnailUrl: null,
          backUrl: null,
          backThumbnailUrl: null,
        },
      },
    ])
    expect(fetch).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: '/ws/2/release-group',
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          'User-Agent': expect.stringContaining('airkino/'),
        }),
      }),
    )
    expect(fetch.mock.calls[0][0].searchParams.get('query')).toBe(
      'primarytype:album AND artist:"John Coltrane" AND releasegroup:"Blue Train"',
    )
  })

  it('keeps q-only API search text broad enough for natural search terms', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ 'release-groups': [] }))
    vi.stubGlobal('fetch', fetch)

    await searchMusicAlbums(directMusic, { q: 'Blue Train Miles Davis' })

    expect(fetch.mock.calls[0][0].searchParams.get('query')).toBe('primarytype:album AND Blue Train Miles Davis')
  })

  it('filters release group search by first release year', async () => {
    const fetch = vi.fn().mockResolvedValue(jsonResponse({ 'release-groups': [] }))
    vi.stubGlobal('fetch', fetch)

    await searchMusicAlbums(directMusic, { tag: 'jazz', releaseType: 'album', year: '2024' })

    expect(fetch.mock.calls[0][0].searchParams.get('query')).toBe(
      'primarytype:album AND tag:jazz AND firstreleasedate:2024',
    )
  })

  it('loads search card cover art through the preferred MusicBrainz release', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: URL | string) => {
        const value = url.toString()
        if (value.includes('/ws/2/release-group')) {
          return Promise.resolve(
            jsonResponse({
              'release-groups': [
                {
                  id: releaseGroupMbid,
                  title: 'Blue Train',
                  'first-release-date': '1958-01',
                  'primary-type': 'Album',
                  'artist-credit': [
                    {
                      name: 'John Coltrane',
                      artist: { id: 'b625448e-bf4a-41c3-a421-72ad46cdb831', name: 'John Coltrane' },
                    },
                  ],
                  releases: [
                    {
                      id: releaseMbid,
                      title: 'Blue Train',
                      date: '1958-01',
                      country: 'US',
                      status: 'Official',
                    },
                  ],
                },
              ],
            }),
          )
        }
        if (value.includes(`/release/${releaseMbid}`)) {
          return Promise.resolve(jsonResponse(coverArtResponse()))
        }
        if (value.includes(`/release-group/${releaseGroupMbid}`)) {
          return Promise.resolve(jsonResponse({}, 404))
        }

        throw new Error(`Unexpected fetch: ${value}`)
      }),
    )

    const page = await discoverMusicAlbums(directMusic, {
      mode: 'genre',
      genre: 'jazz',
      range: 'week',
      chartType: 'albums',
      releaseType: 'album',
      page: 1,
      pageSize: 20,
    })

    expect(page.results[0]?.coverArt.frontThumbnailUrl).toBe('https://cover.example/front-500.jpg')
  })

  it('reads no ListenBrainz chart while ListenBrainz cannot be read', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(
      discoverMusicAlbums(
        { ...directMusic, listenBrainzBaseUrl: null },
        { mode: 'popular', range: 'week', chartType: 'albums', releaseType: 'album', page: 1, pageSize: 20 },
      ),
    ).rejects.toMatchObject({ status: 503, code: 'LISTENBRAINZ_UNAVAILABLE' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('loads popular releases from ListenBrainz as release-key music albums', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          payload: {
            releases: [
              {
                release_mbid: releaseMbid,
                release_name: 'Blue Train',
                artist_name: 'John Coltrane',
                artist_mbids: ['b625448e-bf4a-41c3-a421-72ad46cdb831'],
                listen_count: 12000,
              },
            ],
          },
        }),
      ),
    )

    const page = await discoverMusicAlbums(directMusic, {
      mode: 'popular',
      range: 'all_time',
      chartType: 'albums',
      releaseType: 'album',
      page: 1,
      pageSize: 20,
    })

    expect(page.results).toEqual([
      expect.objectContaining({
        mediaKey: `musicbrainz:release:${releaseMbid}`,
        resourceType: 'release',
        mbid: releaseMbid,
        title: 'Blue Train',
        artist: 'John Coltrane',
        primaryType: 'Album',
      }),
    ])
  })

  it('shows each album of the chart once, however many of its editions are ranked, and still pages on', async () => {
    const edition = (index: number, name: string) => ({
      release_mbid: `0000000${index}-0000-4000-8000-000000000000`,
      release_name: name,
      artist_name: 'BTS',
      listen_count: 100 - index,
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          payload: { releases: [edition(1, 'ARIRANG'), edition(2, 'Indigo'), edition(3, 'arirang (Deluxe)')] },
        }),
      ),
    )
    const page = await discoverMusicAlbums(directMusic, {
      mode: 'popular',
      range: 'week',
      chartType: 'albums',
      releaseType: 'album',
      page: 1,
      pageSize: 3,
    })
    expect(page.results.map((item) => item.title)).toEqual(['ARIRANG', 'Indigo'])
    expect(page.totalPages).toBe(2)
  })

  it('loads popular recordings from ListenBrainz as recording cards linked to their release', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          payload: {
            recordings: [
              {
                caa_id: 45176091348,
                caa_release_mbid: releaseMbid,
                track_name: 'LEMONADE',
                artist_name: 'aespa',
                artist_mbids: ['b51c672b-85e0-48fe-8648-470a2422229f'],
                listen_count: 4139,
              },
            ],
          },
        }),
      ),
    )

    const page = await discoverMusicAlbums(directMusic, {
      mode: 'popular',
      range: 'week',
      chartType: 'tracks',
      releaseType: 'album',
      page: 1,
      pageSize: 20,
    })

    expect(page.results).toEqual([
      expect.objectContaining({
        resourceType: 'recording',
        releaseMediaKey: `musicbrainz:release:${releaseMbid}`,
        title: 'LEMONADE',
        artist: 'aespa',
        scoreLabel: '4.1K',
      }),
    ])
    expect(page.results[0]?.coverArt.frontThumbnailUrl).toContain(`${releaseMbid}/45176091348-500.jpg`)
  })

  it('loads release details with cover art, aliases, media formats, tracks, recordings, and isrcs', async () => {
    vi.stubGlobal('fetch', mockDetailsFetch())

    const item = await getMusicAlbumDetails(directMusic, `musicbrainz:release:${releaseMbid}`)

    expect(item.detailMediaKey).toBe(`musicbrainz:release:${releaseMbid}`)
    expect(item.releaseMbid).toBe(releaseMbid)
    expect(item.releaseGroupMbid).toBe(releaseGroupMbid)
    expect(item.preferredRelease).toEqual({
      mediaKey: `musicbrainz:release:${releaseMbid}`,
      mbid: releaseMbid,
      title: 'Blue Train',
      date: '1958-01',
      country: 'US',
      status: 'Official',
      barcode: '724349534427',
      formats: ['CD'],
    })
    expect(item.coverArt).toEqual({
      frontUrl: 'https://cover.example/front.jpg',
      frontThumbnailUrl: 'https://cover.example/front-500.jpg',
      backUrl: 'https://cover.example/back.jpg',
      backThumbnailUrl: 'https://cover.example/back-250.jpg',
    })
    expect(item.aliases).toEqual([
      {
        name: 'Blue Train alias',
        locale: 'en',
        primary: true,
        type: 'Album name',
      },
      {
        name: 'John Coltrane alias',
        locale: 'en',
        primary: true,
        type: 'Artist name',
      },
    ])
    expect(item.formats).toEqual(['CD'])
    expect(item.media).toEqual([
      {
        position: 1,
        format: 'CD',
        title: null,
        trackCount: 1,
        tracks: [
          {
            position: 1,
            number: '1',
            title: 'Blue Train',
            lengthMs: 643000,
            recordingMbid,
            recordingMediaKey: `musicbrainz:recording:${recordingMbid}`,
            isrcs: ['USBN20300123'],
          },
        ],
      },
    ])
  })

  it('loads release group details through a deterministic preferred release', async () => {
    vi.stubGlobal('fetch', mockDetailsFetch())

    const item = await getMusicAlbumDetails(directMusic, `musicbrainz:release-group:${releaseGroupMbid}`)

    expect(item.detailMediaKey).toBe(`musicbrainz:release-group:${releaseGroupMbid}`)
    expect(item.releaseMbid).toBe(releaseMbid)
    expect(item.releases.map((release) => release.mbid)).toEqual([releaseMbid])
  })

  it('reads an artist and their studio albums and EPs, newest first [spec: music/artist-page]', async () => {
    const artistMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    const fetch = vi.fn().mockImplementation(async (input: string) => {
      const url = new URL(input)
      if (url.pathname.endsWith(`/artist/${artistMbid}`)) {
        return jsonResponse({
          id: artistMbid,
          name: 'Radiohead',
          type: 'Group',
          country: 'GB',
          disambiguation: '',
          'life-span': { begin: '1991', end: null },
          genres: [
            { name: 'art rock', count: 3 },
            { name: 'alternative rock', count: 9 },
          ],
          relations: [
            { type: 'free streaming', url: { resource: 'https://www.deezer.com/artist/399' } },
            { type: 'free streaming', url: { resource: 'https://www.deezer.com/artist/399' } },
            { type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q44190' } },
            { type: 'official homepage', url: { resource: 'https://www.radiohead.com/' } },
          ],
        })
      }
      expect(url.searchParams.get('artist')).toBe(artistMbid)
      expect(url.searchParams.get('type')).toBe('album|ep')
      return jsonResponse({
        'release-groups': [
          { id: releaseGroupMbid, title: 'OK Computer', 'first-release-date': '1997-05-21', 'primary-type': 'Album' },
          {
            id: '11111111-1111-4111-8111-111111111111',
            title: 'I Might Be Wrong',
            'first-release-date': '2001-11-12',
            'primary-type': 'Album',
            'secondary-types': ['Live'],
          },
          {
            id: '22222222-2222-4222-8222-222222222222',
            title: 'In Rainbows',
            'first-release-date': '2007-10-10',
            'primary-type': 'Album',
          },
        ],
      })
    })
    vi.stubGlobal('fetch', fetch)

    const artist = await getMusicArtist(directMusic, `musicbrainz:artist:${artistMbid}`)

    expect(artist).toMatchObject({
      name: 'Radiohead',
      type: 'Group',
      country: 'GB',
      disambiguation: null,
      beginYear: '1991',
      endYear: null,
      genres: ['alternative rock', 'art rock'],
      deezerIds: ['399'],
      wikidataId: 'Q44190',
    })
    expect(String(fetch.mock.calls[0][0])).toContain('inc=genres%2Burl-rels')
    expect(artist.albums.map((album) => [album.title, album.releaseYear])).toEqual([
      ['In Rainbows', '2007'],
      ['OK Computer', '1997'],
    ])
    expect(artist.albums[1].coverArt.frontThumbnailUrl).toBe(
      `https://coverartarchive.org/release-group/${releaseGroupMbid}/front-500`,
    )
    await expect(getMusicArtist(directMusic, 'musicbrainz:release-group:x')).rejects.toThrow('artist key')
  })

  it("names an album's genres, most voted first", async () => {
    vi.stubGlobal('fetch', mockDetailsFetch())

    const item = await getMusicAlbumDetails(directMusic, `musicbrainz:release-group:${releaseGroupMbid}`)

    expect(item.genres).toEqual(['jazz', 'hard bop'])
  })

  it('normalizes missing cover art to null fields', async () => {
    vi.stubGlobal('fetch', mockDetailsFetch({ missingCoverArt: true }))

    const item = await getMusicAlbumDetails(directMusic, `musicbrainz:release:${releaseMbid}`)

    expect(item.coverArt).toEqual({
      frontUrl: null,
      frontThumbnailUrl: null,
      backUrl: null,
      backThumbnailUrl: null,
    })
  })

  it('fails fast when Cover Art Archive returns a non-404 error', async () => {
    vi.stubGlobal('fetch', mockDetailsFetch({ coverArtStatus: 500 }))

    await expect(getMusicAlbumDetails(directMusic, `musicbrainz:release:${releaseMbid}`)).rejects.toMatchObject({
      message: 'Cover Art Archive request failed: 500',
      status: 502,
      code: 'COVER_ART_ARCHIVE_REQUEST_FAILED',
    })
  })

  it('reads MusicBrainz and Cover Art Archive through the targets it is given, such as the cloud mirror', async () => {
    const fetch = vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString())
      if (url.pathname.startsWith('/v1/coverartarchive/')) return jsonResponse({}, 404)
      return jsonResponse({ 'release-groups': [{ id: releaseGroupMbid, title: 'Kind of Blue', releases: [] }] })
    })
    vi.stubGlobal('fetch', fetch)

    await searchMusicAlbums(
      {
        musicbrainz: { baseUrl: 'https://metadata.airkino.test/v1/musicbrainz', language: 'en-US' },
        coverArt: { baseUrl: 'https://metadata.airkino.test/v1/coverartarchive', language: 'en-US' },
        listenBrainzBaseUrl: 'https://metadata.airkino.test/v1/listenbrainz',
      },
      { title: 'Kind of Blue' },
    )

    const urls = fetch.mock.calls.map(([input]) => new URL(input.toString()))
    expect(urls.map((url) => url.origin)).toEqual(urls.map(() => 'https://metadata.airkino.test'))
    expect(urls[0].pathname).toBe('/v1/musicbrainz/release-group')
    expect(urls.slice(1).map((url) => url.pathname)).toContain(`/v1/coverartarchive/release-group/${releaseGroupMbid}`)
  })

  it('reads MusicBrainz through AirMeta without waiting between reads, and comes back when AirMeta is busy [spec: music/pages-read-airmeta-at-once]', async () => {
    const artistMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    let busy = true
    const fetch = vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString())
      if (url.pathname === `/v1/musicbrainz/artist/${artistMbid}`) {
        if (busy) {
          busy = false
          return new Response(null, { status: 503, headers: { 'Retry-After': '0' } })
        }
        return jsonResponse({ id: artistMbid, name: 'Radiohead' })
      }
      return jsonResponse({ 'release-groups': [] })
    })
    vi.stubGlobal('fetch', fetch)
    const mirror = {
      musicbrainz: { baseUrl: 'https://metadata.airkino.test/v1/musicbrainz', language: 'en-US' },
      coverArt: { baseUrl: 'https://metadata.airkino.test/v1/coverartarchive', language: 'en-US' },
      listenBrainzBaseUrl: null,
    }

    const started = Date.now()
    const artist = await getMusicArtist(mirror, `musicbrainz:artist:${artistMbid}`)
    expect(artist).toMatchObject({ name: 'Radiohead', albums: [] })
    // The artist and their albums are asked for together, and the busy answer is retried at once.
    expect(fetch.mock.calls.map(([input]) => new URL(input.toString()).pathname)).toEqual([
      `/v1/musicbrainz/artist/${artistMbid}`,
      '/v1/musicbrainz/release-group',
      `/v1/musicbrainz/artist/${artistMbid}`,
    ])
    expect(Date.now() - started).toBeLessThan(900)
  })

  it('gives up on a busy AirMeta that asks for longer than a page can wait', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503, headers: { 'Retry-After': '30' } })),
    )
    await expect(
      searchMusicAlbums(
        {
          musicbrainz: { baseUrl: 'https://metadata.airkino.test/v1/musicbrainz', language: 'en-US' },
          coverArt: { baseUrl: 'https://metadata.airkino.test/v1/coverartarchive', language: 'en-US' },
          listenBrainzBaseUrl: null,
        },
        { title: 'Kid A' },
      ),
    ).rejects.toMatchObject({ status: 502, code: 'MUSICBRAINZ_REQUEST_FAILED' })
  })

  it('fails fast for unsupported music media keys', async () => {
    await expect(
      getMusicAlbumDetails(directMusic, 'musicbrainz:recording:8f88cc68-4fe2-4f4d-9b0f-ff3d06dba042'),
    ).rejects.toThrow('Unsupported music media key.')
  })

  it('returns clear provider errors for MusicBrainz failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'nope' }, 502)))

    await expect(searchMusicAlbums(directMusic, { title: 'Blue Train' })).rejects.toMatchObject({
      message: 'MusicBrainz request failed: 502',
      status: 502,
      code: 'MUSICBRAINZ_REQUEST_FAILED',
    })
  })
})

function mockDetailsFetch(options: { missingCoverArt?: boolean; coverArtStatus?: number } = {}) {
  return vi.fn().mockImplementation((url: URL | string) => {
    const value = url.toString()
    if (value.includes('/ws/2/release-group/')) {
      return Promise.resolve(jsonResponse(releaseGroupResponse()))
    }
    if (value.includes('/ws/2/release/')) {
      return Promise.resolve(jsonResponse(releaseResponse()))
    }
    if (value.includes('/release/') || value.includes('/release-group/')) {
      if (options.coverArtStatus) return Promise.resolve(jsonResponse({}, options.coverArtStatus))
      return Promise.resolve(options.missingCoverArt ? jsonResponse({}, 404) : jsonResponse(coverArtResponse()))
    }

    throw new Error(`Unexpected fetch: ${value}`)
  })
}

function releaseGroupResponse() {
  return {
    genres: [
      { name: 'hard bop', count: 2 },
      { name: 'jazz', count: 7 },
    ],
    id: releaseGroupMbid,
    title: 'Blue Train',
    'first-release-date': '1958-01',
    'primary-type': 'Album',
    'artist-credit': [
      {
        name: 'John Coltrane',
        artist: { id: 'b625448e-bf4a-41c3-a421-72ad46cdb831', name: 'John Coltrane' },
      },
    ],
    releases: [
      {
        id: releaseMbid,
        title: 'Blue Train',
        date: '1958-01',
        country: 'US',
        status: 'Official',
        barcode: '724349534427',
        media: [{ format: 'CD' }],
      },
    ],
  }
}

function releaseResponse() {
  return {
    id: releaseMbid,
    title: 'Blue Train',
    date: '1958-01',
    country: 'US',
    status: 'Official',
    barcode: '724349534427',
    aliases: [
      {
        name: 'Blue Train alias',
        locale: 'en',
        primary: true,
        type: 'Album name',
      },
    ],
    'artist-credit': [
      {
        name: 'John Coltrane',
        artist: {
          id: 'b625448e-bf4a-41c3-a421-72ad46cdb831',
          name: 'John Coltrane',
          aliases: [
            {
              name: 'John Coltrane alias',
              locale: 'en',
              primary: true,
              type: 'Artist name',
            },
          ],
        },
      },
    ],
    'release-group': releaseGroupResponse(),
    media: [
      {
        position: 1,
        format: 'CD',
        'track-count': 1,
        tracks: [
          {
            position: 1,
            number: '1',
            title: 'Blue Train',
            length: 643000,
            recording: {
              id: recordingMbid,
              title: 'Blue Train',
              isrcs: ['USBN20300123'],
            },
          },
        ],
      },
    ],
  }
}

function coverArtResponse() {
  return {
    images: [
      {
        image: 'https://cover.example/front.jpg',
        front: true,
        back: false,
        thumbnails: {
          '500': 'https://cover.example/front-500.jpg',
        },
      },
      {
        image: 'https://cover.example/back.jpg',
        front: false,
        back: true,
        thumbnails: {
          '250': 'https://cover.example/back-250.jpg',
        },
      },
    ],
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status })
}
