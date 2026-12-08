import type { StorageScanFileMatch } from '@shared/types/library'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getStorageRouting,
  getStorageUsage,
  listScanFileCandidates,
  listStorageChoices,
  listStorageScans,
  listStorages,
  listUnidentifiedFiles,
  matchScanFile,
  nextPage,
  searchBooks,
  searchMusicAlbums,
  skipScanFile,
} from '@/lib/api'
import { isLiveConnected } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

export function useStorages() {
  return useQuery({
    queryKey: queryKeys.storages,
    queryFn: async () => (await listStorages()).items,
  })
}

export function useStorageRouting() {
  return useQuery({
    queryKey: queryKeys.storageRouting,
    queryFn: getStorageRouting,
  })
}

export function useStorageChoices() {
  return useQuery({
    queryKey: queryKeys.storageChoices,
    queryFn: async () => (await listStorageChoices()).items,
  })
}

export function useStorageScans(poll = true) {
  return useQuery({
    queryKey: queryKeys.storageScans,
    queryFn: () => listStorageScans({ page: 1, pageSize: 20 }),
    refetchInterval: (query) =>
      poll &&
      !isLiveConnected() &&
      query.state.data?.some((scan) => scan.status === 'queued' || scan.status === 'running')
        ? 3000
        : false,
  })
}

export function useStorageUsage() {
  return useQuery({ queryKey: queryKeys.storageUsage, queryFn: getStorageUsage })
}

export function useUnidentifiedFiles(storageId?: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.scanFiles.list(storageId),
    queryFn: ({ pageParam }) => listUnidentifiedFiles({ storageId, page: pageParam }),
    initialPageParam: 1,
    getNextPageParam: nextPage,
    refetchOnWindowFocus: true,
  })
}

export function useUnidentifiedCounts() {
  return useQuery({
    queryKey: queryKeys.scanFiles.counts,
    queryFn: async () => (await listUnidentifiedFiles({ page: 1, pageSize: 1 })).countsByStorage,
    refetchOnWindowFocus: true,
  })
}

export function useScanFileCandidates(fileId: string | null) {
  return useQuery({
    queryKey: queryKeys.scanFiles.candidates(fileId ?? ''),
    queryFn: () => listScanFileCandidates(fileId ?? ''),
    enabled: fileId !== null,
    staleTime: 5 * 60_000,
  })
}

export function useScanMatchSearch(kind: 'album' | 'book', query: string | null) {
  return useQuery({
    queryKey: queryKeys.scanFiles.search(kind, query ?? ''),
    queryFn: async () =>
      kind === 'album'
        ? (await searchMusicAlbums({ query: query ?? '', page: 1, pageSize: 12 })).results
        : (await searchBooks({ query: query ?? '', page: 1, pageSize: 12 })).results,
    enabled: query !== null,
    staleTime: 5 * 60_000,
  })
}

function useResolveScanFile<T>(mutationFn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.scanFiles.root }),
        queryClient.invalidateQueries({ queryKey: queryKeys.storageUsage }),
        queryClient.invalidateQueries({ queryKey: queryKeys.library.root }),
      ])
    },
  })
}

export function useMatchScanFile() {
  return useResolveScanFile((input: { fileId: string; match: StorageScanFileMatch }) =>
    matchScanFile(input.fileId, input.match),
  )
}

export function useSkipScanFile() {
  return useResolveScanFile((fileId: string) => skipScanFile(fileId))
}
