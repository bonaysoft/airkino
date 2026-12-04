import { type NovelChartId, parseNovelMediaKey } from '@shared/novels'
import {
  NOVEL_PLATFORMS,
  type NovelCatalogueInput,
  type NovelChapter,
  type NovelDetails,
  type NovelPlatform,
  type NovelSearchItem,
} from '@shared/types'
import type { Deps } from './deps'
import { addonRecords, addonSources } from './metadata-addon-state'
import { NovelProviderError } from './ports'

export async function novelCatalogueAccess(deps: Deps) {
  const catalogue = deps.novelCatalogue
  if (!catalogue) return null
  const record = (await addonRecords(deps)).get('daosearch')
  if (record?.enabled === false) return null
  if (record?.apiKey) return { catalogue, key: record.apiKey }
  return (await catalogue.managed()) ? { catalogue, key: null } : null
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
  'qidian-new-books': { platform: 'qidian', name: 'newbook' },
  'jjwxc-all-time': { platform: 'jjwxc', name: 'alltime' },
}

export async function getNovelChart(deps: Deps, chart: NovelChartId): Promise<NovelSearchItem[] | null> {
  const { platform, name } = chartSources[chart]
  const baseUrl = await platformBase(deps, platform)
  return baseUrl ? deps.novelProvider.chart(baseUrl, platform, name) : null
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
  const access = identity && (await novelCatalogueAccess(deps))
  if (identity && access) {
    const details = await access.catalogue.novel(identity.platform, identity.id, access.key, language).catch(() => null)
    if (details) return { ...details, mediaKey, id: identity.id, platform: identity.platform }
  }
  const { baseUrl, platform, id } = await novelSource(deps, mediaKey)
  return deps.novelProvider.novel(baseUrl, platform, id)
}

export async function listNovelChapters(deps: Deps, mediaKey: string): Promise<NovelChapter[]> {
  const { baseUrl, platform, id } = await novelSource(deps, mediaKey)
  return deps.novelProvider.chapters(baseUrl, platform, id)
}

/**
 * Searches every platform AirMeta serves at once, taking their matches in turn so that each
 * platform's best come first. A platform that cannot be read is left out; when none can, it fails.
 */
export async function searchNovels(deps: Deps, query: string, language?: string): Promise<NovelSearchItem[]> {
  const access = await novelCatalogueAccess(deps)
  if (access) {
    const results = await access.catalogue.search(query, access.key, language).catch(() => null)
    if (results?.length) return results
  }
  const bases = await Promise.all(
    NOVEL_PLATFORMS.map(async (platform) => [platform, await platformBase(deps, platform)] as const),
  )
  const served = bases.filter((entry): entry is readonly [NovelPlatform, string] => entry[1] !== null)
  if (served.length === 0) throw new NovelProviderError('AirMeta serves no novel platform now.', 503)
  const settled = await Promise.allSettled(
    served.map(([platform, baseUrl]) => deps.novelProvider.search(baseUrl, platform, query)),
  )
  const lists = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  if (lists.length === 0) {
    const failure = settled.find((result) => result.status === 'rejected')
    throw failure?.reason instanceof Error ? failure.reason : new NovelProviderError('Novel search failed.', 502)
  }
  const longest = Math.max(...lists.map((list) => list.length))
  const merged: NovelSearchItem[] = []
  for (let index = 0; index < longest; index += 1) {
    for (const list of lists) if (list[index]) merged.push(list[index])
  }
  return merged
}
