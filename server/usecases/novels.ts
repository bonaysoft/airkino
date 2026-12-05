import { type NovelChartId, parseNovelMediaKey } from '@shared/novels'
import type { NovelCatalogueInput, NovelChapter, NovelDetails, NovelPlatform, NovelSearchItem } from '@shared/types'
import type { Deps } from './deps'
import { addonRecords, addonSources } from './metadata-addon-state'
import { type MetadataReadOptions, NovelProviderError } from './ports'

export async function novelCatalogueAccess(deps: Deps, options?: MetadataReadOptions) {
  const catalogue = deps.novelCatalogue
  if (!catalogue) return null
  const record = (await addonRecords(deps)).get('daosearch')
  if (!record?.enabled) return null
  if (record?.apiKey) return { catalogue, key: record.apiKey }
  return (await catalogue.proxyAvailable(options)) ? { catalogue, key: null } : null
}

export async function listNovelGenres(deps: Deps, platform: NovelPlatform) {
  const access = await novelCatalogueAccess(deps)
  if (!access) return null
  const genres = await access.catalogue.genres(platform, access.key)
  return [...new Map(genres.filter((genre) => genre.zh).map((genre) => [genre.zh, genre])).values()]
}

export async function browseNovels(deps: Deps, input: NovelCatalogueInput, language?: string) {
  const access = await novelCatalogueAccess(deps)
  return access ? access.catalogue.browse(input, access.key, language) : null
}

const chartSources: Record<NovelChartId, { platform: NovelPlatform; name: string }> = {
  'qidian-monthly-tickets': { platform: 'qidian', name: 'yuepiao' },
  'jjwxc-monthly': { platform: 'jjwxc', name: 'monthly' },
  'qidian-bestsellers': { platform: 'qidian', name: 'hotsales' },
  'jjwxc-quarterly': { platform: 'jjwxc', name: 'quarterly' },
  'qidian-new-books': { platform: 'qidian', name: 'pubnewbook' },
  'jjwxc-all-time': { platform: 'jjwxc', name: 'totalscore' },
}

async function requiredCatalogue(deps: Deps, options?: MetadataReadOptions) {
  const access = await novelCatalogueAccess(deps, options)
  if (!access) throw new NovelProviderError('DaoSearch is unavailable.', 503)
  return access
}

export async function getNovelChart(deps: Deps, chart: NovelChartId, language?: string): Promise<NovelSearchItem[]> {
  const { platform, name } = chartSources[chart]
  const { catalogue, key } = await requiredCatalogue(deps)
  return catalogue.chart(platform, name, key, language)
}

/** Where a platform's novels are read: AirMeta's mirror, while it serves that platform. */
async function platformBase(deps: Deps, platform: NovelPlatform): Promise<string | null> {
  return (await addonSources(deps, platform))?.[platform] ?? null
}

async function novelSource(deps: Deps, mediaKey: string) {
  const novel = parseNovelMediaKey(mediaKey)
  if (!novel) throw new NovelProviderError('Novel not found.', 404)
  const baseUrl = await platformBase(deps, novel.platform)
  if (!baseUrl) throw new NovelProviderError(`AirMeta does not serve ${novel.platform} now.`, 503)
  return { ...novel, baseUrl }
}

export async function getNovel(deps: Deps, mediaKey: string, language?: string): Promise<NovelDetails> {
  const identity = parseNovelMediaKey(mediaKey)
  if (!identity) throw new NovelProviderError('Novel not found.', 404)
  const { catalogue, key } = await requiredCatalogue(deps)
  const details = await catalogue.novel(identity.platform, identity.id, key, language)
  return { ...details, mediaKey, id: identity.id, platform: identity.platform }
}

export async function listNovelChapters(deps: Deps, mediaKey: string): Promise<NovelChapter[]> {
  const { baseUrl, platform, id } = await novelSource(deps, mediaKey)
  return deps.novelProvider.chapters(baseUrl, platform, id)
}

export async function searchNovels(
  deps: Deps,
  query: string,
  language?: string,
  options?: MetadataReadOptions,
): Promise<NovelSearchItem[]> {
  const { catalogue, key } = await requiredCatalogue(deps, options)
  return catalogue.search(query, key, language, options)
}
