import type { MusicChartItem, ResourcePage } from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { type MusicChartProvider, type MusicChartQuery, type MusicCountryChartQuery, MusicProviderError } from './ports'

export type MusicChartDeps = Partial<
  Pick<Deps, 'metadataCloud' | 'metadataSettingsRepo' | 'musicCharts' | 'musicCountryCharts'>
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
