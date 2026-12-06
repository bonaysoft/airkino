import type { StorageScanFileMatch } from '@shared/types/library'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getStorageUsage,
  listScanFileCandidates,
  listStorageChoices,
  listStorageScans,
  listStorages,
  listUnidentifiedFiles,
  matchScanFile,
  skipScanFile,
} from '@/lib/api'
import { isLiveConnected } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

/** Administrators only: the full shared storages. */
export function useStorages() {
  return useQuery({
    queryKey: queryKeys.storages,
    queryFn: async () => (await listStorages()).items,
  })
}

/** Any user: the enabled shared storages to choose from. */
export function useStorageChoices() {
  return useQuery({
    queryKey: queryKeys.storageChoices,
    queryFn: async () => (await listStorageChoices()).items,
  })
}

/** The latest scans, refreshed as they move on (polled while one runs and the live connection is down). */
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

/** How full each storage is by kind of content, and the library totals. */
export function useStorageUsage() {
  return useQuery({ queryKey: queryKeys.storageUsage, queryFn: getStorageUsage })
}

/** Video files scans could not identify, of one storage or all. */
export function useUnidentifiedFiles(storageId?: string) {
  return useQuery({
    queryKey: queryKeys.scanFiles.list(storageId),
    queryFn: () => listUnidentifiedFiles({ storageId }),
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

/** Matching or skipping a file changes the workspace, the capacity bars and the library. */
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
