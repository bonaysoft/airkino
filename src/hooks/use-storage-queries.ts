import { useQuery } from '@tanstack/react-query'
import { listStorages } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useStorages(enabled = true) {
  return useQuery({
    queryKey: queryKeys.storages,
    queryFn: async () => (await listStorages()).items,
    enabled,
  })
}
