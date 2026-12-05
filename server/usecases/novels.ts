import { type NovelChartId, parseNovelMediaKey } from '@shared/novels'
import type { NovelCatalogueInput, NovelChapter, NovelDetails, NovelPlatform, NovelSearchItem } from '@shared/types'
import type { Deps } from './deps'
import { airMetaNovelSource } from './metadata-addon-state'
import { type MetadataReadOptions, NovelProviderError } from './ports'

export async function novelCatalogueAccess(deps: Deps, options?: MetadataReadOptions) {
  const catalogue = deps.novelCatalogue
  if (!catalogue) return null
  const baseUrl = await airMetaNovelSource(deps, options)
  return baseUrl ? { catalogue, baseUrl } : null
}

export async function listNovelGenres(deps: Deps, platform: NovelPlatform) {
  const access = await novelCatalogueAccess(deps)
  if (!access) return null
  const genres = await access.catalogue.genres(platform, access.baseUrl)
  return [...new Map(genres.filter((genre) => genre.zh).map((genre) => [genre.zh, genre])).values()]
}

export async function browseNovels(deps: Deps, input: NovelCatalogueInput, language?: string) {
  const access = await novelCatalogueAccess(deps)
  return access ? access.catalogue.browse(input, access.baseUrl, language) : null
}

const chartSources: Record<NovelChartId, { platform: NovelPlatform; name: string }> = {
  'qidian-monthly-tickets': { platform: 'qidian', name: 'yuepiao' },
  'jjwxc-monthly': { platform: 'jjwxc', name: 'monthly' },
  'qidian-bestsellers': { platform: 'qidian', name: 'hotsales' },
  'jjwxc-quarterly': { platform: 'jjwxc', name: 'quarterly' },
  'qidian-new-books': { platform: 'qidian', name: 'newbook' },
  'jjwxc-all-time': { platform: 'jjwxc', name: 'alltime' },
}

async function requiredCatalogue(deps: Deps, options?: MetadataReadOptions) {
  const access = await novelCatalogueAccess(deps, options)
  if (!access) throw new NovelProviderError('The AirMeta novel catalogue is unavailable.', 503)
  return access
}

export async function getNovelChart(deps: Deps, chart: NovelChartId, language?: string): Promise<NovelSearchItem[]> {
  const { platform, name } = chartSources[chart]
  const { catalogue, baseUrl } = await requiredCatalogue(deps)
  return catalogue.chart(platform, name, baseUrl, language)
}

export async function getNovel(deps: Deps, mediaKey: string, language?: string): Promise<NovelDetails> {
  const identity = parseNovelMediaKey(mediaKey)
  if (!identity) throw new NovelProviderError('Novel not found.', 404)
  const { catalogue, baseUrl } = await requiredCatalogue(deps)
  const details = await catalogue.novel(identity.platform, identity.id, baseUrl, language)
  return { ...details, mediaKey, id: identity.id, platform: identity.platform }
}

export async function listNovelChapters(deps: Deps, mediaKey: string): Promise<NovelChapter[]> {
  const identity = parseNovelMediaKey(mediaKey)
  if (!identity) throw new NovelProviderError('Novel not found.', 404)
  const { baseUrl } = await requiredCatalogue(deps)
  return deps.novelProvider.chapters(baseUrl, identity.platform, identity.id)
}

export async function searchNovels(
  deps: Deps,
  query: string,
  language?: string,
  options?: MetadataReadOptions,
): Promise<NovelSearchItem[]> {
  const { catalogue, baseUrl } = await requiredCatalogue(deps, options)
  return catalogue.search(query, baseUrl, language, options)
}
