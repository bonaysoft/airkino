import { useQuery } from '@tanstack/react-query'
import { listStorageChoices, listStorages } from '@/lib/api'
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
