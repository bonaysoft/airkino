import type { MusicChartItem, ResourcePage } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { readCountryMusicChart, readMusicChart, readNewMusicReleases, readSpotifyChart } from './music-charts'
import { type MusicArtworkRecord, MusicProviderError } from './ports'

const PAGE: ResourcePage<MusicChartItem> = { results: [], page: 1, totalPages: 1, totalResults: 0 }
const query = { kind: 'albums', genreId: 0, page: 1, pageSize: 20 } as const

function depsWith(listed: string[], chart = vi.fn(async () => PAGE)) {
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
    await expect(readMusicChart(deps, query)).resolves.toBe(PAGE)
    await expect(readNewMusicReleases(deps, { page: 1, pageSize: 20 })).resolves.toBe(PAGE)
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
    await expect(readCountryMusicChart(deps, country)).resolves.toBe(PAGE)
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
  const song = (id: string, thumbnailUrl: string | null = null): MusicChartItem => ({
    mediaKey: `kworb:track:${id}`,
    provider: 'kworb',
    resourceType: 'track',
    title: id,
    artist: 'Artist',
    albumTitle: null,
    releaseType: null,
    releaseDate: null,
    explicit: false,
    imageUrl: thumbnailUrl,
    thumbnailUrl,
    standing: null,
  })
  const cover = (name: string) => ({ imageUrl: `https://dz/${name}-xl.jpg`, thumbnailUrl: `https://dz/${name}.jpg` })

  function spotifyDeps(
    listed: string[],
    chart = vi.fn(async (): Promise<ResourcePage<MusicChartItem>> => PAGE),
    kept: MusicArtworkRecord[] = [],
  ) {
    const saved: MusicArtworkRecord[] = []
    const deezerCovers = vi.fn(async (songs: MusicChartItem[]) =>
      songs.map((item) => (item.title === 'unknown' ? null : cover(item.title))),
    )
    const musicArtworkRepo = {
      find: async (keys: string[]) => new Map(kept.filter((r) => keys.includes(r.key)).map((r) => [r.key, r])),
      save: async (records: MusicArtworkRecord[]) => {
        saved.push(...records)
      },
    }
    return {
      chart,
      deezerCovers,
      saved,
      deps: { ...depsWith(listed).deps, musicArtworkRepo, spotifyCharts: { chart, deezerCovers } },
    }
  }

  it('reads kworb.net while AirMeta serves it, with Apple Music while it can be read', async () => {
    const apple = spotifyDeps(['kworb', 'applemusic'])
    await expect(readSpotifyChart(apple.deps, query)).resolves.toEqual(PAGE)
    expect(apple.chart).toHaveBeenCalledWith({ ...query, withAppleMusic: true })
    const alone = spotifyDeps(['kworb'])
    await readSpotifyChart(alone.deps, query)
    expect(alone.chart).toHaveBeenCalledWith({ ...query, withAppleMusic: false })
  })

  it("looks up on Deezer only the songs without a cover that it has not kept, and keeps Deezer's answers", async () => {
    const page = {
      ...PAGE,
      results: [song('apple', 'https://apple/400.jpg'), song('kept'), song('new'), song('unknown')],
    }
    const { deps, deezerCovers, saved } = spotifyDeps(
      ['kworb', 'deezer'],
      vi.fn(async () => page),
      [{ key: 'kworb:track:kept', ...cover('kept'), checkedAt: Date.now() }],
    )
    const read = await readSpotifyChart(deps, query)
    expect(deezerCovers).toHaveBeenCalledWith([song('new'), song('unknown')])
    expect(read.results.map((item) => item.thumbnailUrl)).toEqual([
      'https://apple/400.jpg',
      'https://dz/kept.jpg',
      'https://dz/new.jpg',
      null,
    ])
    expect(saved.map(({ key, thumbnailUrl }) => [key, thumbnailUrl])).toEqual([
      ['kworb:track:new', 'https://dz/new.jpg'],
      ['kworb:track:unknown', null],
    ])
  })

  it('reads no Deezer cover while Deezer is off', async () => {
    const page = { ...PAGE, results: [song('new')] }
    const { deps, deezerCovers } = spotifyDeps(
      ['kworb'],
      vi.fn(async () => page),
    )
    expect((await readSpotifyChart(deps, query)).results).toEqual([song('new')])
    expect(deezerCovers).not.toHaveBeenCalled()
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
