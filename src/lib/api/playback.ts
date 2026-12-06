import type { ExternalSubtitle, PlayerPreferences } from '@shared/types/library'
import type { ContinueWatching, PlaybackReport, PlaybackState, SeriesPlayback } from '@shared/types/shelf'
import { apiRequest, query } from './client'

/** A film, or one episode of a series, by its TMDB ids. */
export type PlaybackTitle =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }

function playbackPath(title: PlaybackTitle): string {
  if (title.kind === 'movie') return `/api/playback/movies/${encodeURIComponent(title.tmdbId)}`
  return `/api/playback/series/${encodeURIComponent(title.tmdbId)}/seasons/${encodeURIComponent(
    title.seasonNumber,
  )}/episodes/${encodeURIComponent(title.episodeNumber)}`
}

/** Where the signed-in member is in a film or episode; Jellyfin clients share it. */
export function getPlayback(title: PlaybackTitle): Promise<PlaybackState> {
  return apiRequest<PlaybackState>(playbackPath(title), 'Failed to load where you were.')
}

/** What the signed-in member watched of a series, and the episode it goes on with. */
export function getSeriesPlayback(tmdbId: number): Promise<SeriesPlayback> {
  return apiRequest<SeriesPlayback>(
    `/api/playback/series/${encodeURIComponent(tmdbId)}`,
    'Failed to load what you watched.',
  )
}

export function reportPlayback(
  title: PlaybackTitle,
  report: PlaybackReport,
  init?: Pick<RequestInit, 'keepalive'>,
): Promise<{ tracked: boolean; played: boolean }> {
  return apiRequest(playbackPath(title), 'Failed to save where you are.', {
    method: 'PUT',
    body: JSON.stringify(report),
    ...init,
  })
}

/** Films and episodes the member stopped partway through, most recently played first. */
export function getContinueWatching(limit: number, language: string): Promise<ContinueWatching> {
  return apiRequest<ContinueWatching>(
    `/api/playback/continue-watching${query({ limit, language })}`,
    'Failed to load where you left off.',
  )
}

/** Subtitles stored next to a file, as WebVTT tracks. */
export async function listFileSubtitles(fileId: string): Promise<ExternalSubtitle[]> {
  const response = await apiRequest<{ items: ExternalSubtitle[] }>(
    `/api/media-files/${encodeURIComponent(fileId)}/subtitles`,
    'Failed to load subtitles.',
  )
  return response.items
}

export function getPlayerPreferences(): Promise<PlayerPreferences> {
  return apiRequest<PlayerPreferences>('/api/me/player-preferences', 'Failed to load your player.')
}

export function setPlayerPreferences(preferences: PlayerPreferences): Promise<PlayerPreferences> {
  return apiRequest<PlayerPreferences>('/api/me/player-preferences', 'Failed to save your player.', {
    method: 'PUT',
    body: JSON.stringify(preferences),
  })
}
