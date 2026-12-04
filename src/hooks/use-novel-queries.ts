import type { NovelChartId } from '@shared/novels'
import type { NovelCatalogueInput, NovelPlatform } from '@shared/types'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  followNovel,
  getNovel,
  getNovelCatalogue,
  getNovelChart,
  getNovelGenres,
  listNovelChapters,
  listNovelFollows,
  markNovelSeen,
  searchNovels,
  unfollowNovel,
} from '@/lib/api'
import { ApiError } from '@/lib/api/client'
import { queryKeys } from '@/lib/query-keys'
import { useAppRuntimeConfig } from './use-admin-queries'

const HOUR = 60 * 60 * 1000
const FIVE_MINUTES = 5 * 60 * 1000

export function useNovelGenres(platform: NovelPlatform | null) {
  return useQuery({
    queryKey: ['novels', 'genres', platform],
    queryFn: () => getNovelGenres(platform ?? 'qidian'),
    enabled: Boolean(platform),
    staleTime: FIVE_MINUTES,
    retry: false,
  })
}

export function useNovelCatalogue(input: NovelCatalogueInput, enabled: boolean) {
  const { i18n } = useTranslation()
  return useQuery({
    queryKey: ['novels', 'catalogue', input, i18n.language],
    queryFn: ({ signal }) => getNovelCatalogue(input, i18n.language, signal),
    enabled,
    staleTime: FIVE_MINUTES,
    retry: false,
  })
}

export function useNovelCharts(ids: readonly NovelChartId[]) {
  const { i18n } = useTranslation()
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: queryKeys.novels.chart(id, i18n.language),
      queryFn: ({ signal }) => getNovelChart(id, i18n.language, signal),
      staleTime: FIVE_MINUTES,
      retry: (failures: number, error: Error) => failures < 1 && !(error instanceof ApiError && error.status === 404),
    })),
  })
}

export function useNovelSearch(query: string) {
  const { i18n } = useTranslation()
  return useQuery({
    queryKey: queryKeys.novels.search(query, i18n.language),
    queryFn: () => searchNovels(query, i18n.language),
    enabled: query.length > 0,
    staleTime: HOUR,
  })
}

export function useNovel(mediaKey: string | null) {
  const { i18n } = useTranslation()
  return useQuery({
    queryKey: queryKeys.novels.details(mediaKey ?? '', i18n.language),
    queryFn: () => getNovel(mediaKey ?? '', i18n.language),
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

/** The novels the member follows, with their new chapters. */
/** Whether Novels shows at all: it is hidden while DaoSearch is off. */
export function useNovelsEnabled(): boolean {
  return useAppRuntimeConfig().data?.novelsEnabled === true
}

/** The novels the member follows; not asked for while Novels is hidden. */
export function useNovelFollows() {
  const enabled = useNovelsEnabled()
  return useQuery({ queryKey: queryKeys.novels.follows, queryFn: listNovelFollows, enabled })
}

/** Follows or stops following a novel, keeping the Following list current. */
export function useNovelFollowToggle() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ mediaKey, follow }: { mediaKey: string; follow: boolean }) =>
      follow ? followNovel(mediaKey).then(() => undefined) : unfollowNovel(mediaKey),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.novels.follows }),
  })
}

/**
 * Opening a followed novel with new chapters clears them; the list shows the count until then.
 * It runs once per novel opened.
 */
export function useMarkNovelSeen(mediaKey: string | null, newChapters: number) {
  const client = useQueryClient()
  const { mutate } = useMutation({
    mutationFn: markNovelSeen,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.novels.follows }),
  })
  useEffect(() => {
    if (mediaKey && newChapters > 0) mutate(mediaKey)
  }, [mediaKey, newChapters, mutate])
}
