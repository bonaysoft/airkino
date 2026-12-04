import type { BookDiscoveryInput, MusicDiscoveryInput } from '@shared/types'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { discoverBooks, discoverMusicAlbums, getBookDetails, getMusicAlbumDetails, searchBooks } from '@/lib/api'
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

export function useBookDetails(mediaKey: string, options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.books.details(mediaKey),
    queryFn: async () => await getBookDetails(mediaKey),
    enabled: mediaKey.length > 0 && options?.enabled !== false,
    placeholderData: keepPreviousData,
  })
}

/** One page after another of the music catalogue: a chart, or albums of a genre or year. */
export function useMusicDiscovery(discovery: Omit<MusicDiscoveryInput, 'page'>, options?: { enabled?: boolean }) {
  return useInfiniteQuery({
    queryKey: queryKeys.music.discover(discovery),
    queryFn: async ({ pageParam }) => discoverMusicAlbums({ ...discovery, page: pageParam }),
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
