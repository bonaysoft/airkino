import { useQuery } from '@tanstack/react-query'
import { getNovel, listNovelChapters, searchNovels } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

const HOUR = 60 * 60 * 1000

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
