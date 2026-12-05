import type { BookDiscoveryInput } from '@shared/types'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getTmdbLanguage } from '@/i18n'
import {
  discoverBooks,
  getBookDetails,
  getMusicAlbumDetails,
  type MusicChartId,
  readMusicChart,
  searchBooks,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useBookSearch(query: string, discovery: Omit<BookDiscoveryInput, 'page'>) {
  return useInfiniteQuery({
    queryKey: query ? queryKeys.books.search(query) : queryKeys.books.discover(discovery),
    queryFn: async ({ pageParam }) =>
      query ? searchBooks({ query, page: pageParam }) : discoverBooks({ ...discovery, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.page < lastPage.totalPages ? lastPage.page + 1 : undefined),
  })
}

/** A book in the reader's language: a Chinese reader gets its Chinese title when Douban Book knows it. */
export function useBookDetails(mediaKey: string, options?: { enabled?: boolean }) {
  const { i18n } = useTranslation()
  const language = getTmdbLanguage(i18n.language)
  return useQuery({
    queryKey: [...queryKeys.books.details(mediaKey), language],
    queryFn: async () => await getBookDetails(mediaKey, language),
    enabled: mediaKey.length > 0 && options?.enabled !== false,
    placeholderData: keepPreviousData,
  })
}

/** One page after another of a Deezer music chart. */
export function useMusicChart(
  chartId: MusicChartId,
  input: { genre?: number; country?: string; pageSize: number },
  options?: { enabled?: boolean },
) {
  return useInfiniteQuery({
    queryKey: queryKeys.music.chart(chartId, input),
    queryFn: async ({ pageParam }) => readMusicChart(chartId, { ...input, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: (lastPage) => (lastPage.page < lastPage.totalPages ? lastPage.page + 1 : undefined),
    enabled: options?.enabled !== false,
  })
}

export function useMusicAlbumDetails(mediaKey: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.music.details(mediaKey),
    queryFn: async () => await getMusicAlbumDetails(mediaKey),
    enabled: mediaKey.length > 0 && options?.enabled !== false,
    placeholderData: keepPreviousData,
  })
}
