import {
  type ListenBrainzChartProvider,
  type MusicChartPaging,
  type MusicChartQuery,
  type MusicCountryChartQuery,
  MusicProviderError,
  type SpotifyChartQuery,
} from '@server/modules/metadata'
import type { MusicChartItem, ResourcePage } from '@shared/types/metadata'
import type { Deps } from './deps'

type ChartDeps = Pick<Deps, 'musicCharts' | 'musicCountryCharts' | 'spotifyCharts' | 'listenBrainzCharts'>
const chartProviders = {
  deezer: 'musicCharts',
  applemusic: 'musicCountryCharts',
  kworb: 'spotifyCharts',
  listenbrainz: 'listenBrainzCharts',
} as const

export type MusicChartSource = keyof typeof chartProviders

export function isMusicChartSource(source: string): source is MusicChartSource {
  return Object.hasOwn(chartProviders, source)
}

export function musicChartSourceAvailable(deps: ChartDeps, source: MusicChartSource): boolean {
  return Boolean(deps[chartProviders[source]])
}

type ChartPage = Promise<ResourcePage<MusicChartItem>>

async function read(source: MusicChartSource, load: () => ChartPage | undefined): ChartPage {
  const page = load()
  if (!page) throw new MusicProviderError(`The ${source} chart is unavailable.`, 503, 'CHART_UNAVAILABLE')
  return page
}

export function readMusicChart(deps: ChartDeps, query: MusicChartQuery): ChartPage {
  return read('deezer', () => deps.musicCharts?.chart(query))
}

export function readNewMusicReleases(deps: ChartDeps, query: MusicChartPaging): ChartPage {
  return read('deezer', () => deps.musicCharts?.newReleases(query))
}

export function readCountryMusicChart(deps: ChartDeps, query: MusicCountryChartQuery): ChartPage {
  return read('applemusic', () => deps.musicCountryCharts?.chart(query))
}

export function readSpotifyChart(deps: ChartDeps, query: SpotifyChartQuery): ChartPage {
  return read('kworb', () => deps.spotifyCharts?.chart(query))
}

export function readListenBrainzChart(
  deps: ChartDeps,
  query: Parameters<ListenBrainzChartProvider['chart']>[0],
): ChartPage {
  return read('listenbrainz', () => deps.listenBrainzCharts?.chart(query))
}
