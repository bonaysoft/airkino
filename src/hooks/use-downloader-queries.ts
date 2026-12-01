import { useQuery } from '@tanstack/react-query'
import { listDownloaderChoices, listDownloaders } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** Administrators only: the full shared downloaders, refetched every `refetchInterval` ms when given. */
export function useDownloaders(refetchInterval: number | false = false) {
  return useQuery({
    queryKey: queryKeys.downloaders,
    queryFn: async () => (await listDownloaders()).items,
    refetchInterval,
  })
}

/** Any user: the enabled shared downloaders to choose from. */
export function useDownloaderChoices() {
  return useQuery({
    queryKey: queryKeys.downloaderChoices,
    queryFn: async () => (await listDownloaderChoices()).items,
  })
}
