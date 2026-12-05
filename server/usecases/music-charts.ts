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
type ChartPage = Promise<ResourcePage<MusicChartItem>>

async function read(
  deps: ChartDeps,
  source: 'deezer' | 'applemusic' | 'kworb' | 'listenbrainz',
  load: () => ChartPage | undefined,
): ChartPage {
  const sources = await addonSources(deps, source)
  const page = sources && load()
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
