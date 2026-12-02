import { useQuery } from '@tanstack/react-query'
import { getTitleAvailability } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

const downloadingPollMs = 5_000

/** Where one film or series stands for the signed-in member; polls while it downloads. */
export function useTitleAvailability(mediaKey: string | null) {
  return useQuery({
    queryKey: queryKeys.availability.title(mediaKey ?? ''),
    queryFn: async () => (await getTitleAvailability([mediaKey as string]))[0] ?? null,
    enabled: Boolean(mediaKey),
    refetchInterval: (query) => (query.state.data?.state === 'downloading' ? downloadingPollMs : false),
    refetchOnWindowFocus: true,
  })
}
