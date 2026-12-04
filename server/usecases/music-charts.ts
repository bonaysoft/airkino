import type { MusicChartItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { type MusicChartProvider, type MusicChartQuery, MusicProviderError } from './ports'

export type MusicChartDeps = Partial<Pick<Deps, 'metadataCloud' | 'metadataSettingsRepo' | 'musicCharts'>>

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

async function read(
  deps: MusicChartDeps,
  load: (charts: MusicChartProvider) => Promise<ResourcePage<MusicChartItem>>,
): Promise<ResourcePage<MusicChartItem>> {
  if (!deps.musicCharts || !(await addonSources(deps, 'deezer'))) {
    throw new MusicProviderError('Deezer cannot be read now.', 503, 'DEEZER_UNAVAILABLE')
  }
  try {
    return await load(deps.musicCharts)
  } catch (error) {
    if (error instanceof MusicProviderError) throw error
    throw new MusicProviderError(`Deezer could not be reached: ${String(error)}`, 502, 'DEEZER_FAILED')
  }
}
