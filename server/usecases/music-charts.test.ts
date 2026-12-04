import { describe, expect, it, vi } from 'vitest'
import { readCountryMusicChart, readMusicChart, readNewMusicReleases, readSpotifyChart } from './music-charts'
import { MusicProviderError } from './ports'

const PAGE = { results: [], page: 1, totalPages: 1, totalResults: 0 }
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
  function spotifyDeps(listed: string[], chart = vi.fn(async () => PAGE)) {
    return { chart, deps: { ...depsWith(listed).deps, spotifyCharts: { chart } } }
  }

  it('reads kworb.net while AirMeta serves it, with Deezer and Apple Music while each can be read', async () => {
    const both = spotifyDeps(['kworb', 'deezer'])
    await expect(readSpotifyChart(both.deps, query)).resolves.toBe(PAGE)
    expect(both.chart).toHaveBeenCalledWith({ ...query, withDeezer: true, withAppleMusic: false })
    const apple = spotifyDeps(['kworb', 'applemusic'])
    await readSpotifyChart(apple.deps, query)
    expect(apple.chart).toHaveBeenCalledWith({ ...query, withDeezer: false, withAppleMusic: true })
    const alone = spotifyDeps(['kworb'])
    await readSpotifyChart(alone.deps, query)
    expect(alone.chart).toHaveBeenCalledWith({ ...query, withDeezer: false, withAppleMusic: false })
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
