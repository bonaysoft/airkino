import type { PlayerKind } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  getContinueWatching,
  getPlayback,
  getPlayerPreferences,
  getSeasonAvailability,
  listFileSubtitles,
  type PlaybackTitle,
  setPlayerPreferences,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** Where the member is in a film or episode (shared with Jellyfin clients). */
export function usePlayback(title: PlaybackTitle | null) {
  return useQuery({
    queryKey: queryKeys.playback.title(title),
    queryFn: () => getPlayback(title as PlaybackTitle),
    enabled: Boolean(title),
    refetchOnWindowFocus: true,
  })
}

export function useFileSubtitles(fileId: string | null) {
  return useQuery({
    queryKey: queryKeys.playback.subtitles(fileId ?? ''),
    queryFn: () => listFileSubtitles(fileId as string),
    enabled: Boolean(fileId),
    staleTime: 5 * 60 * 1000,
  })
}

export function useSeasonAvailability(tmdbId: number, seasonNumber: number | null) {
  return useQuery({
    queryKey: queryKeys.availability.season(tmdbId, seasonNumber ?? -1),
    queryFn: () => getSeasonAvailability(tmdbId, seasonNumber as number),
    enabled: tmdbId > 0 && seasonNumber !== null && seasonNumber >= 0,
  })
}

/** The member's default player, remembered on the server per user. */
export function usePlayerPreferences() {
  return useQuery({
    queryKey: queryKeys.playback.preferences,
    queryFn: getPlayerPreferences,
    staleTime: 10 * 60 * 1000,
  })
}

export function useSetDefaultPlayer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (defaultPlayer: PlayerKind) => setPlayerPreferences({ defaultPlayer }),
    onMutate: async (defaultPlayer) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.playback.preferences })
      const previous = queryClient.getQueryData(queryKeys.playback.preferences)
      queryClient.setQueryData(queryKeys.playback.preferences, { defaultPlayer })
      return { previous }
    },
    onError: (_error, _player, context) => {
      queryClient.setQueryData(queryKeys.playback.preferences, context?.previous)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.playback.preferences }),
  })
}

/** Films and episodes the member stopped partway through (Home's Continue watching). */
export function useContinueWatching(limit = 12) {
  return useQuery({
    queryKey: queryKeys.playback.continueWatching(limit),
    queryFn: () => getContinueWatching(limit),
    refetchOnWindowFocus: true,
  })
}
