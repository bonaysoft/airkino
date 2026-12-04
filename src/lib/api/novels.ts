import type { NovelChartId } from '@shared/novels'
import type { NovelChapter, NovelDetails, NovelSearchItem } from '@shared/types'
import { apiRequest, query } from './client'

/** Web novels on every platform AirMeta serves. */
export async function searchNovels(text: string) {
  return (
    await apiRequest<{ items: NovelSearchItem[] }>(
      `/api/catalog/novels${query({ q: text })}`,
      'Failed to search novels.',
    )
  ).items
}

export async function getNovelChart(id: NovelChartId, signal: AbortSignal) {
  return (
    await apiRequest<{ items: NovelSearchItem[] }>(
      `/api/catalog/novel-charts/${id}`,
      'Failed to load the novel chart.',
      {
        signal,
      },
    )
  ).items
}

export async function getNovel(mediaKey: string) {
  return apiRequest<NovelDetails>(`/api/catalog/novels/${encodeURIComponent(mediaKey)}`, 'Failed to load the novel.')
}

export async function listNovelChapters(mediaKey: string) {
  return (
    await apiRequest<{ items: NovelChapter[] }>(
      `/api/catalog/novels/${encodeURIComponent(mediaKey)}/chapters`,
      'Failed to load the chapters.',
    )
  ).items
}
