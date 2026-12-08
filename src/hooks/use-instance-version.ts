import { useQuery } from '@tanstack/react-query'
import { getInstanceVersion } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useInstanceVersion(enabled = true) {
  return useQuery({
    queryKey: queryKeys.instanceVersion,
    queryFn: getInstanceVersion,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  })
}
