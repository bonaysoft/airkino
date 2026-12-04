import type { NovelChartId } from '@shared/novels'
import type {
  NovelCatalogueInput,
  NovelCataloguePage,
  NovelChapter,
  NovelDetails,
  NovelPlatform,
  NovelSearchItem,
} from '@shared/types'
import { apiRequest, query } from './client'

/** Web novels on every platform AirMeta serves. */
export async function searchNovels(text: string, language?: string) {
  return (
    await apiRequest<{ items: NovelSearchItem[] }>(
      `/api/catalog/novels${query({ q: text, language })}`,
      'Failed to search novels.',
    )
  ).items
}

export async function getNovelChart(id: NovelChartId, language: string, signal: AbortSignal) {
  return (
    await apiRequest<{ items: NovelSearchItem[] }>(
      `/api/catalog/novel-charts/${id}${query({ language })}`,
      'Failed to load the novel chart.',
      {
        signal,
      },
    )
  ).items
}

export async function getNovel(mediaKey: string, language?: string) {
  return apiRequest<NovelDetails>(
    `/api/catalog/novels/${encodeURIComponent(mediaKey)}${query({ language })}`,
    'Failed to load the novel.',
  )
}

export async function getNovelGenres(platform: NovelPlatform) {
  return apiRequest<{ available: boolean; items: Array<{ zh: string; en: string | null }> }>(
    `/api/catalog/novel-genres${query({ platform })}`,
    'Failed to read novel genres.',
  )
}

export async function getNovelCatalogue(input: NovelCatalogueInput, language: string, signal: AbortSignal) {
  return apiRequest<NovelCataloguePage>(
    `/api/catalog/novel-catalogue${query({ ...input, language })}`,
    'Failed to load the novel catalogue.',
    { signal },
  )
}

export async function listNovelChapters(mediaKey: string) {
  return (
    await apiRequest<{ items: NovelChapter[] }>(
      `/api/catalog/novels/${encodeURIComponent(mediaKey)}/chapters`,
      'Failed to load the chapters.',
    )
  ).items
}
