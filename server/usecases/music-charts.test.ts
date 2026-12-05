import type { MusicChartItem, ResourcePage } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { readCountryMusicChart, readMusicChart, readNewMusicReleases, readSpotifyChart } from './music-charts'
import { MusicProviderError } from './ports'

const PAGE: ResourcePage<MusicChartItem> = { results: [], page: 1, totalPages: 1, totalResults: 0 }
const query = { kind: 'albums', genreId: 0, page: 1, pageSize: 20 } as const

function depsWith(listed: string[], chart = vi.fn(async (): Promise<ResourcePage<MusicChartItem>> => PAGE)) {
  return {
    chart,
    deps: {
      musicCharts: { chart, newReleases: vi.fn(async () => PAGE) },
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta/v1/${provider}`,
        providers: async () => listed,
        batch: async () => [],
      } as never,
    },
  }
}

describe('music charts [spec: music/charts-from-deezer]', () => {
  it('reads Deezer while AirMeta serves it', async () => {
    const { deps, chart } = depsWith(['deezer'])
    await expect(readMusicChart(deps, query)).resolves.toEqual(PAGE)
    await expect(readNewMusicReleases(deps, { page: 1, pageSize: 20 })).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(query)
  })

  it('reads nothing when AirMeta does not serve Deezer', async () => {
    const { deps, chart } = depsWith(['musicbrainz'])
    await expect(readMusicChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'DEEZER_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = depsWith(
      ['deezer'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const error = await readMusicChart(deps, query).catch((caught) => caught)
    expect(error).toBeInstanceOf(MusicProviderError)
    expect(error).toMatchObject({ status: 502, code: 'DEEZER_FAILED' })
  })
})

describe('country music charts [spec: music/charts-by-country]', () => {
  const country = { country: 'cn', kind: 'albums', page: 1, pageSize: 20 } as const
  function countryDeps(listed: string[], chart = vi.fn(async () => PAGE)) {
    return { chart, deps: { ...depsWith(listed).deps, musicCountryCharts: { chart } } }
  }

  it('reads Apple Music while AirMeta serves it', async () => {
    const { deps, chart } = countryDeps(['applemusic'])
    await expect(readCountryMusicChart(deps, country)).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(country)
  })

  it('reads nothing when AirMeta does not serve Apple Music', async () => {
    const { deps, chart } = countryDeps(['deezer'])
    await expect(readCountryMusicChart(deps, country)).rejects.toMatchObject({
      status: 503,
      code: 'APPLE_MUSIC_UNAVAILABLE',
    })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = countryDeps(
      ['applemusic'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(readCountryMusicChart(deps, country)).rejects.toMatchObject({
      status: 502,
      code: 'APPLE_MUSIC_FAILED',
    })
  })
})

describe('Spotify music charts [spec: music/charts-spotify-by-country]', () => {
  const query = { country: 'jp', page: 1, pageSize: 20 }
  function spotifyDeps(listed: string[], chart = vi.fn(async () => PAGE)) {
    const covers = vi.fn(async ({ songs }: { songs: { item: unknown }[] }) => songs.map((song) => song.item))
    return { chart, covers, deps: { ...depsWith(listed).deps, spotifyCharts: { chart, covers } as never } }
  }

  it('reads kworb.net while AirMeta serves it, with Deezer and Apple Music covers while each can be read', async () => {
    const both = spotifyDeps(['kworb', 'deezer'])
    await expect(readSpotifyChart(both.deps, query)).resolves.toEqual(PAGE)
    expect(both.chart).toHaveBeenCalledWith(query)
    expect(both.covers).toHaveBeenCalledWith({ country: 'jp', songs: [], withDeezer: true, withAppleMusic: false })
    const apple = spotifyDeps(['kworb', 'applemusic'])
    await readSpotifyChart(apple.deps, query)
    expect(apple.covers).toHaveBeenCalledWith(expect.objectContaining({ withDeezer: false, withAppleMusic: true }))
  })

  it('reads nothing when AirMeta does not serve kworb.net', async () => {
    const { deps, chart } = spotifyDeps(['deezer'])
    await expect(readSpotifyChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'KWORB_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = spotifyDeps(
      ['kworb'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(readSpotifyChart(deps, query)).rejects.toMatchObject({ status: 502, code: 'KWORB_FAILED' })
  })
})

const MBID = {
  recording: 'f1a6a40f-78f5-4918-968d-f64363bae94c',
  releaseGroup: '48117b90-a16e-34ca-a514-19c702df1158',
  artist: '056e4f3e-d505-4dad-8ec1-d04f521cbb56',
}

function entry(provider: MusicChartItem['provider'], resourceType: MusicChartItem['resourceType'], pageKey: string) {
  return {
    mediaKey: pageKey,
    provider,
    resourceType,
    pageKey,
    title: `${pageKey} title`,
    artist: resourceType === 'artist' ? null : 'Daft Punk',
    albumTitle: null,
    releaseType: null,
    releaseDate: null,
    explicit: false,
    imageUrl: null,
    thumbnailUrl: null,
    standing: null,
  } satisfies MusicChartItem
}

const pageOf = (results: MusicChartItem[]) => ({ results, page: 1, totalPages: 1, totalResults: results.length })

describe('chart entries by their MusicBrainz ids [spec: music/chart-links-by-id]', () => {
  const matched = { musicbrainz: MBID, title: null, artist: null }

  it('keys each entry by the MusicBrainz id AirMeta matched it to, read in one batch, else by its source id', async () => {
    const items = [
      entry('deezer', 'track', 'deezer:track:3135556'),
      entry('deezer', 'album', 'deezer:album:302127'),
      entry('deezer', 'artist', 'deezer:artist:27'),
      entry('deezer', 'track', 'deezer:track:9'),
      entry('deezer', 'album', 'deezer:album:10'),
    ]
    const match = vi.fn(async () => [matched, matched, matched, { musicbrainz: null, title: null, artist: null }, null])
    const deps = {
      ...depsWith(
        ['deezer'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
    }
    const page = await readMusicChart(deps, query)
    expect(match).toHaveBeenCalledTimes(1)
    expect(match).toHaveBeenCalledWith([
      { source: 'deezer', type: 'track', id: '3135556', title: 'deezer:track:3135556 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'album', id: '302127', title: 'deezer:album:302127 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'artist', id: '27', title: 'deezer:artist:27 title' },
      { source: 'deezer', type: 'track', id: '9', title: 'deezer:track:9 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'album', id: '10', title: 'deezer:album:10 title', artist: 'Daft Punk' },
    ])
    expect(page.results.map((item) => item.pageKey)).toEqual([
      `musicbrainz:recording:${MBID.recording}`,
      `musicbrainz:release-group:${MBID.releaseGroup}`,
      `musicbrainz:artist:${MBID.artist}`,
      'deezer:track:9',
      'deezer:album:10',
    ])
    const releases = await readNewMusicReleases(deps, { page: 1, pageSize: 20 })
    expect(releases.results).toEqual([])
  })

  it("keys Apple Music's entries likewise, and shows the chart while AirMeta cannot match", async () => {
    const items = [entry('applemusic', 'album', 'applemusic:album:1')]
    const chart = vi.fn(async () => pageOf(items))
    const base = depsWith(['applemusic']).deps
    const matchedDeps = { ...base, musicCountryCharts: { chart }, musicIds: { match: vi.fn(async () => [matched]) } }
    const country = { country: 'us', kind: 'albums', page: 1, pageSize: 20 } as const
    expect((await readCountryMusicChart(matchedDeps, country)).results[0]?.pageKey).toBe(
      `musicbrainz:release-group:${MBID.releaseGroup}`,
    )
    const failing = {
      ...matchedDeps,
      musicIds: {
        match: vi.fn(async () => {
          throw new Error('AirMeta down')
        }),
      },
    }
    expect((await readCountryMusicChart(failing, country)).results[0]?.pageKey).toBe('applemusic:album:1')
    const without = { ...base, musicCountryCharts: { chart } }
    expect((await readCountryMusicChart(without, country)).results[0]?.pageKey).toBe('applemusic:album:1')
  })

  it("matches a Spotify chart's songs by Spotify id and hands the cover step each song's album", async () => {
    const songs = [
      entry('kworb', 'track', 'spotify:track:4GvJskA0Jn4NorP2YWxuaf'),
      entry('kworb', 'track', 'spotify:track:5GvJskA0Jn4NorP2YWxuaf'),
    ]
    const covers = vi.fn(async ({ songs }: { songs: { item: MusicChartItem }[] }) => songs.map((song) => song.item))
    const match = vi.fn(async () => [matched, null])
    const deps = {
      ...depsWith(['kworb']).deps,
      spotifyCharts: { chart: vi.fn(async () => pageOf(songs)), covers },
      musicIds: { match },
    }
    const page = await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })
    expect(match).toHaveBeenCalledTimes(1)
    expect((match.mock.calls as unknown[][])[0]?.[0]).toMatchObject([
      { source: 'spotify', type: 'track', id: '4GvJskA0Jn4NorP2YWxuaf' },
      { source: 'spotify', type: 'track', id: '5GvJskA0Jn4NorP2YWxuaf' },
    ])
    expect(covers.mock.calls[0]?.[0].songs).toMatchObject([
      { item: { pageKey: `musicbrainz:recording:${MBID.recording}` }, releaseGroup: MBID.releaseGroup },
      { item: { pageKey: 'spotify:track:5GvJskA0Jn4NorP2YWxuaf' }, releaseGroup: null },
    ])
    expect(page.results.map((item) => item.pageKey)).toEqual([
      `musicbrainz:recording:${MBID.recording}`,
      'spotify:track:5GvJskA0Jn4NorP2YWxuaf',
    ])
    // A cover step that fails leaves the songs without covers rather than the chart unread.
    covers.mockRejectedValueOnce(new Error('AirMeta down'))
    expect((await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })).results).toHaveLength(2)
  })

  it('asks nothing for an entry whose key names no source AirMeta maps', async () => {
    const match = vi.fn(async () => [])
    const items = [entry('deezer', 'track', 'other:track:1')]
    const deps = {
      ...depsWith(
        ['deezer'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
    }
    expect((await readMusicChart(deps, query)).results[0]?.pageKey).toBe('other:track:1')
    expect(match).not.toHaveBeenCalled()
  })
})

describe('artist photos on a chart [spec: music/artist-photo-deezer-first]', () => {
  it("keeps Deezer's photo, and shows fanart.tv's only for a matched artist Deezer has none of", async () => {
    const withPhoto = { ...entry('deezer', 'artist', 'deezer:artist:1'), thumbnailUrl: 'https://cdn/1.jpg' }
    const items = [
      withPhoto,
      entry('deezer', 'artist', 'deezer:artist:2'),
      entry('deezer', 'artist', 'deezer:artist:3'),
    ]
    const other = { ...MBID, artist: '9fff2f8a-21e6-47de-a2b8-7f449929d43f' }
    const match = vi.fn(async () => [
      { musicbrainz: MBID, title: null, artist: null },
      { musicbrainz: other, title: null, artist: null },
      null,
    ])
    const fanartArtist = vi.fn(async (_target: unknown, mbid: string) => ({
      backgroundUrl: null,
      photoUrl: `https://fanart/${mbid}.jpg`,
    }))
    const deps = {
      ...depsWith(
        ['deezer', 'fanart'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
      metadataSettingsRepo: { listAddons: async () => [] } as never,
      metadataAddons: { fanartArtist } as never,
    }
    const page = await readMusicChart(deps, { ...query, kind: 'artists' })
    expect(page.results.map((item) => item.thumbnailUrl)).toEqual([
      'https://cdn/1.jpg',
      `https://fanart/${other.artist}.jpg`,
      null,
    ])
    expect(fanartArtist).toHaveBeenCalledTimes(1)
  })
})
