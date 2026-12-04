import { useQuery } from '@tanstack/react-query'
import { createPlayAddress, getSeasonAvailability, getTitleAvailability } from '@/lib/api'
import { isLiveConnected } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

const downloadingPollMs = 5_000

/** Where one film or series stands for the signed-in member; polls while it downloads and the live connection is down. */
export function useTitleAvailability(mediaKey: string | null) {
  return useQuery({
    queryKey: queryKeys.availability.title(mediaKey ?? ''),
    queryFn: async () => (await getTitleAvailability([mediaKey as string]))[0] ?? null,
    enabled: Boolean(mediaKey),
    refetchInterval: (query) =>
      !isLiveConnected() && query.state.data?.state === 'downloading' ? downloadingPollMs : false,
    refetchOnWindowFocus: true,
  })
}

/** Where each episode of a season stands for the signed-in member; polls while one downloads and the live connection is down. */
export function useSeasonAvailability(tmdbId: number, seasonNumber: number | null) {
  return useQuery({
    queryKey: queryKeys.availability.season(tmdbId, seasonNumber ?? -1),
    queryFn: () => getSeasonAvailability(tmdbId, seasonNumber as number),
    enabled: seasonNumber !== null && tmdbId > 0,
    refetchInterval: (query) =>
      !isLiveConnected() &&
      (query.state.data?.state === 'downloading' || query.state.data?.otherEpisodes === 'downloading')
        ? downloadingPollMs
        : false,
    refetchOnWindowFocus: true,
  })
}

/** Where many films and series stand at once (batched by the API client), keyed by media key. */
export function useTitlesAvailability(mediaKeys: readonly string[], options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.availability.titles(mediaKeys),
    queryFn: async () => new Map((await getTitleAvailability(mediaKeys)).map((item) => [item.mediaKey, item])),
    enabled: mediaKeys.length > 0 && options?.enabled !== false,
  })
}

const playAddressStaleMs = 60 * 60 * 1000

/**
 * A play address for an external player, fetched ahead so the button can be a plain link: a
 * browser opens an app's URL scheme only from the click itself. Addresses live for hours, so
 * one is reused for an hour.
 */
export function usePlayAddress(fileId: string | null) {
  return useQuery({
    queryKey: queryKeys.availability.playAddress(fileId ?? ''),
    queryFn: () => createPlayAddress(fileId as string),
    enabled: Boolean(fileId),
    staleTime: playAddressStaleMs,
    refetchInterval: playAddressStaleMs,
  })
}
