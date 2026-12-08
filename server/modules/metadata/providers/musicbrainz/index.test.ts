import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMusicAlbum, getMusicAlbumDetails, getMusicArtist, musicBrainzMusicProvider } from '.'

const directMusic = {
  musicbrainz: { baseUrl: 'https://musicbrainz.org/ws/2', language: 'en-US' },
}
const releaseGroupMbid = 'f5093c06-23e3-404f-aeaa-40f72885ee3a'
const releaseMbid = '59211ea4-fb59-49dd-a69e-83d1666a1aa5'
const recordingMbid = '8f88cc68-4fe2-4f4d-9b0f-ff3d06dba042'

describe('music provider', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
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
      frontUrl: `https://coverartarchive.org/release/${releaseMbid}/front`,
      frontThumbnailUrl: `https://coverartarchive.org/release/${releaseMbid}/front-500`,
      backUrl: `https://coverartarchive.org/release/${releaseMbid}/back`,
      backThumbnailUrl: `https://coverartarchive.org/release/${releaseMbid}/back-500`,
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

  it('reads an album page from fixed MusicBrainz paths, the album from one read', async () => {
    const fetch = mockDetailsFetch()
    vi.stubGlobal('fetch', fetch)

    const album = await getMusicAlbum(directMusic, `musicbrainz:release-group:${releaseGroupMbid}`)

    const releaseGroupPath = `https://musicbrainz.org/ws/2/release-group/${releaseGroupMbid}?fmt=json&inc=artist-credits%2Breleases%2Bgenres`
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([releaseGroupPath])
    expect(album).toMatchObject({
      mediaKey: `musicbrainz:release-group:${releaseGroupMbid}`,
      title: 'Blue Train',
      artist: 'John Coltrane',
      genres: ['jazz', 'hard bop'],
      preferredEditionKey: `musicbrainz:release:${releaseMbid}`,
    })

    fetch.mockClear()
    await getMusicAlbumDetails(directMusic, `musicbrainz:release:${releaseMbid}`)
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([
      `https://musicbrainz.org/ws/2/release/${releaseMbid}?fmt=json&inc=artist-credits%2Brelease-groups%2Bmedia%2Brecordings%2Bisrcs%2Baliases`,
    ])
  })

  it('reads an artist and their studio albums and EPs, newest first', async () => {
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
    })
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get('inc')).toBe('genres')
    expect(artist.albums.map((album) => [album.title, album.releaseYear])).toEqual([
      ['In Rainbows', '2007'],
      ['OK Computer', '1997'],
    ])
    expect(artist.albums[0]).toMatchObject({
      primaryType: 'Album',
      secondaryTypes: [],
      appearance: false,
      listenCount: null,
    })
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

  it("falls back to the album's cover when the release has none of its own", async () => {
    vi.stubGlobal('fetch', mockDetailsFetch({ releaseCovers: { front: false, back: false } }))

    const item = await getMusicAlbumDetails(directMusic, `musicbrainz:release:${releaseMbid}`)

    expect(item.coverArt).toEqual({
      frontUrl: `https://coverartarchive.org/release-group/${releaseGroupMbid}/front`,
      frontThumbnailUrl: `https://coverartarchive.org/release-group/${releaseGroupMbid}/front-500`,
      backUrl: null,
      backThumbnailUrl: null,
    })
  })

  it('reads MusicBrainz through AirMeta without waiting between reads, and comes back when AirMeta is busy', async () => {
    const artistMbid = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
    let busy = true
    const fetch = vi.fn(async (input: URL | string) => {
      const url = new URL(input.toString())
      if (url.pathname === `/api/mirrors/musicbrainz/artist/${artistMbid}`) {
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
      musicbrainz: { baseUrl: 'https://metadata.app.test/api/mirrors/musicbrainz', language: 'en-US' },
    }

    const started = Date.now()
    const artist = await getMusicArtist(mirror, `musicbrainz:artist:${artistMbid}`)
    expect(artist).toMatchObject({ name: 'Radiohead', albums: [] })
    expect(fetch.mock.calls.map(([input]) => new URL(input.toString()).pathname)).toEqual([
      `/api/mirrors/musicbrainz/artist/${artistMbid}`,
      '/api/mirrors/musicbrainz/release-group',
      `/api/mirrors/musicbrainz/artist/${artistMbid}`,
    ])
    expect(Date.now() - started).toBeLessThan(900)
  })

  it('names the album a song is filed under: its earliest studio album, with its cover', async () => {
    const okComputer = 'b1392450-e666-3926-a536-22c65f834433'
    const fetch = vi.fn().mockImplementation(() =>
      jsonResponse({
        id: recordingMbid,
        title: 'Paranoid Android',
        length: 387000,
        isrcs: ['GBAYE9700137'],
        'artist-credit': [
          {
            name: 'Radiohead',
            joinphrase: '',
            artist: { id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711', name: 'Radiohead' },
          },
        ],
        releases: [
          {
            id: releaseMbid,
            title: 'Paranoid Android',
            status: 'Official',
            date: '1997-05-26',
            'release-group': {
              id: '0c7b1c5c-0000-4000-8000-000000000001',
              title: 'Paranoid Android',
              'primary-type': 'Single',
              'secondary-types': [],
            },
          },
          {
            id: '9f2c1bd6-0000-4000-8000-000000000002',
            title: 'OK Computer',
            status: 'Official',
            date: '1997-06-16',
            'release-group': { id: okComputer, title: 'OK Computer', 'primary-type': 'Album', 'secondary-types': [] },
          },
        ],
      }),
    )
    vi.stubGlobal('fetch', fetch)

    const song = await musicBrainzMusicProvider.recording(directMusic, `musicbrainz:recording:${recordingMbid}`)

    expect(new URL(fetch.mock.calls[0][0].toString()).searchParams.get('inc')).toBe(
      'artist-credits+releases+release-groups+isrcs',
    )
    expect(song).toMatchObject({
      title: 'Paranoid Android',
      durationMs: 387000,
      artists: [{ id: 'a74b1b7f-71a5-4011-9441-d0b5e4122711', name: 'Radiohead' }],
      album: {
        mediaKey: `musicbrainz:release-group:${okComputer}`,
        releaseGroupMbid: okComputer,
        title: 'OK Computer',
        primaryType: 'Album',
        releaseYear: '1997',
        coverArt: { frontUrl: expect.stringContaining(`/release-group/${okComputer}/front`) },
      },
    })
  })

  it('fails fast for unsupported music media keys', async () => {
    await expect(
      getMusicAlbumDetails(directMusic, 'musicbrainz:recording:8f88cc68-4fe2-4f4d-9b0f-ff3d06dba042'),
    ).rejects.toThrow('Unsupported music media key.')
  })
})

function mockDetailsFetch(options: { releaseCovers?: { front: boolean; back: boolean } } = {}) {
  return vi.fn().mockImplementation((url: URL | string) => {
    const value = url.toString()
    if (value.includes('/ws/2/release-group/')) {
      return Promise.resolve(jsonResponse(releaseGroupResponse()))
    }
    if (value.includes('/ws/2/release/')) {
      return Promise.resolve(
        jsonResponse({
          ...releaseResponse(),
          'cover-art-archive': options.releaseCovers ?? { front: true, back: true },
        }),
      )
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

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status })
}
