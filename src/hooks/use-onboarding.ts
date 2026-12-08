import { useQuery } from '@tanstack/react-query'
import { getOnboardingStatus } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useOnboarding(enabled = true) {
  return useQuery({
    queryKey: queryKeys.onboarding,
    queryFn: getOnboardingStatus,
    enabled,
    staleTime: 30_000,
    retry: false,
  })
}
