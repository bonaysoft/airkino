import type { NovelChartId } from '@shared/novels'
import { useQueries, useQuery } from '@tanstack/react-query'
import { getNovel, getNovelChart, listNovelChapters, searchNovels } from '@/lib/api'
import { ApiError } from '@/lib/api/client'
import { queryKeys } from '@/lib/query-keys'

const HOUR = 60 * 60 * 1000

export function useNovelCharts(ids: readonly NovelChartId[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.novels.chart(id),
      queryFn: ({ signal }) => getNovelChart(id, signal),
      staleTime: HOUR,
      retry: (failures: number, error: Error) => failures < 1 && !(error instanceof ApiError && error.status === 404),
    })),
  })
}

export function useNovelSearch(query: string) {
  return useQuery({
    queryKey: queryKeys.novels.search(query),
    queryFn: () => searchNovels(query),
    enabled: query.length > 0,
    staleTime: HOUR,
  })
}

export function useNovel(mediaKey: string | null) {
  return useQuery({
    queryKey: queryKeys.novels.details(mediaKey ?? ''),
    queryFn: () => getNovel(mediaKey ?? ''),
    enabled: Boolean(mediaKey),
    staleTime: HOUR,
  })
}

export function useNovelChapters(mediaKey: string | null) {
  return useQuery({
    queryKey: queryKeys.novels.chapters(mediaKey ?? ''),
    queryFn: () => listNovelChapters(mediaKey ?? ''),
    enabled: Boolean(mediaKey),
    staleTime: HOUR,
  })
}
