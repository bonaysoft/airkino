import type { MusicChartItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { findArtwork } from './music-artwork'
import {
  type MusicChartProvider,
  type MusicChartQuery,
  type MusicCountryChartQuery,
  MusicProviderError,
  type SpotifyChartQuery,
} from './ports'

export type MusicChartDeps = Partial<
  Pick<
    Deps,
    | 'metadataCloud'
    | 'metadataSettingsRepo'
    | 'musicArtworkRepo'
    | 'musicCharts'
    | 'musicCountryCharts'
    | 'spotifyCharts'
  >
>

/** One page of a Deezer chart, while Deezer is on and AirMeta serves it. */
export function readMusicChart(deps: MusicChartDeps, query: MusicChartQuery): Promise<ResourcePage<MusicChartItem>> {
  return read(deps, (charts) => charts.chart(query))
}

/** One page of Deezer's newest releases, likewise. */
export function readNewMusicReleases(
  deps: MusicChartDeps,
  input: { page: number; pageSize: number },
): Promise<ResourcePage<MusicChartItem>> {
  return read(deps, (charts) => charts.newReleases(input))
}

/** One page of Apple Music's most played albums or songs in a country, while AirMeta serves Apple Music. */
export async function readCountryMusicChart(
  deps: MusicChartDeps,
  query: MusicCountryChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCountryCharts
  if (!charts || !(await addonSources(deps, 'applemusic'))) {
    throw new MusicProviderError('Apple Music cannot be read now.', 503, 'APPLE_MUSIC_UNAVAILABLE')
  }
  return guard('Apple Music', 'APPLE_MUSIC_FAILED', () => charts.chart(query))
}

/**
 * One page of Spotify's daily song chart of a country, from kworb.net while AirMeta serves it. Songs
 * get their covers from the country's Apple Music chart, and the rest from Deezer while it can be
 * read. Deezer's covers are kept with the other music artwork, so a song is looked up there only
 * when it is new to the cache or its entry has gone stale, not on every read of a chart.
 */
export async function readSpotifyChart(
  deps: MusicChartDeps,
  query: Omit<SpotifyChartQuery, 'withAppleMusic'>,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.spotifyCharts
  if (!charts || !(await addonSources(deps, 'kworb'))) {
    throw new MusicProviderError('kworb.net cannot be read now.', 503, 'KWORB_UNAVAILABLE')
  }
  const withAppleMusic = Boolean(await addonSources(deps, 'applemusic'))
  const page = await guard('kworb.net', 'KWORB_FAILED', () => charts.chart({ ...query, withAppleMusic }))
  const bare = page.results.filter((item) => !item.thumbnailUrl).map((item) => ({ key: item.mediaKey, item }))
  const covers = await findArtwork(deps, bare, (songs) => charts.deezerCovers(songs.map((song) => song.item)))
  if (covers.size === 0) return page
  return {
    ...page,
    results: page.results.map((item) => {
      const cover = covers.get(item.mediaKey)
      return cover ? { ...item, imageUrl: cover.imageUrl, thumbnailUrl: cover.thumbnailUrl } : item
    }),
  }
}

async function read(
  deps: MusicChartDeps,
  load: (charts: MusicChartProvider) => Promise<ResourcePage<MusicChartItem>>,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCharts
  if (!charts || !(await addonSources(deps, 'deezer'))) {
    throw new MusicProviderError('Deezer cannot be read now.', 503, 'DEEZER_UNAVAILABLE')
  }
  return guard('Deezer', 'DEEZER_FAILED', () => load(charts))
}

/** Reports a failure that is not already the provider's own as the provider being unreachable. */
async function guard<T>(name: string, code: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (error instanceof MusicProviderError) throw error
    throw new MusicProviderError(`${name} could not be reached: ${String(error)}`, 502, code)
  }
}
