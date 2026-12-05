import type { MusicChartItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import {
  type ListenBrainzChartProvider,
  type MusicChartQuery,
  type MusicCountryChartQuery,
  MusicProviderError,
  type SpotifyChartQuery,
} from './ports'

type ChartDeps = Pick<
  Deps,
  | 'metadataCloud'
  | 'metadataSettingsRepo'
  | 'musicCharts'
  | 'musicCountryCharts'
  | 'spotifyCharts'
  | 'listenBrainzCharts'
>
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

export async function musicChartSourceAvailable(deps: ChartDeps, source: MusicChartSource): Promise<boolean> {
  return Boolean(deps[chartProviders[source]] && (await addonSources(deps, source)))
}

type ChartPage = Promise<ResourcePage<MusicChartItem>>

async function read(deps: ChartDeps, source: MusicChartSource, load: () => ChartPage | undefined): ChartPage {
  const page = (await musicChartSourceAvailable(deps, source)) && load()
  if (!page) throw new MusicProviderError(`The ${source} chart is unavailable.`, 503, 'CHART_UNAVAILABLE')
  return page
}

export function readMusicChart(deps: ChartDeps, query: MusicChartQuery): ChartPage {
  return read(deps, 'deezer', () => deps.musicCharts?.chart(query))
}

export function readNewMusicReleases(deps: ChartDeps, query: { page: number; pageSize: number }): ChartPage {
  return read(deps, 'deezer', () => deps.musicCharts?.newReleases(query))
}

export function readCountryMusicChart(deps: ChartDeps, query: MusicCountryChartQuery): ChartPage {
  return read(deps, 'applemusic', () => deps.musicCountryCharts?.chart(query))
}

export function readSpotifyChart(deps: ChartDeps, query: SpotifyChartQuery): ChartPage {
  return read(deps, 'kworb', () => deps.spotifyCharts?.chart(query))
}

export function readListenBrainzChart(
  deps: ChartDeps,
  query: Parameters<ListenBrainzChartProvider['chart']>[0],
): ChartPage {
  return read(deps, 'listenbrainz', () => deps.listenBrainzCharts?.chart(query))
}
