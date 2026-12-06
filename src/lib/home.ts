import type { RecentLibraryTitle } from '@shared/types/library'
import type { ContinueWatchingItem } from '@shared/types/shelf'
import { episodeWatchPath } from '@/lib/episode-play'
import { timeLeft } from '@/lib/players'

type Translate = (key: string, options?: Record<string, unknown>) => string

const DAY_MS = 24 * 60 * 60 * 1000

/** Where a Continue watching entry resumes: straight into the web player, which picks up the saved place. */
export function continueWatchingPath(item: ContinueWatchingItem): string {
  if (item.kind === 'episode' && item.seasonNumber !== null && item.episodeNumber !== null) {
    return episodeWatchPath(item.tmdbId, item.seasonNumber, item.episodeNumber)
  }
  return `/watch/movie/${item.tmdbId}`
}

/** The film's or series' own page. */
export function continueWatchingTitlePath(item: ContinueWatchingItem): string {
  return item.kind === 'movie' ? `/movies/${item.tmdbId}` : `/series/${item.tmdbId}`
}

/** How far through it the member is, from 0 to 100. */
export function watchedPercent(item: Pick<ContinueWatchingItem, 'positionSeconds' | 'durationSeconds'>): number {
  if (!item.durationSeconds) return 0
  return Math.min(100, Math.max(0, Math.round((item.positionSeconds / item.durationSeconds) * 100)))
}

/** `23 minutes` or `1 h 18 min` left; null when the length is unknown. */
export function timeLeftLabel(
  item: Pick<ContinueWatchingItem, 'positionSeconds' | 'durationSeconds'>,
  t: Translate,
): string | null {
  if (!item.durationSeconds) return null
  const left = timeLeft(item.positionSeconds, item.durationSeconds)
  return left.hours ? t('timeHoursMinutes', left) : t('timeMinutes', left)
}

/** `S1 · E3 · 23 minutes left`, or `23 minutes left` for a film. */
export function continueWatchingLine(item: ContinueWatchingItem, t: Translate): string {
  const parts: string[] = []
  if (item.kind === 'episode' && item.seasonNumber !== null && item.episodeNumber !== null) {
    parts.push(t('homeEpisodeShort', { season: item.seasonNumber, episode: item.episodeNumber }))
  }
  const left = timeLeftLabel(item, t)
  if (left) parts.push(t('homeTimeLeft', { left }))
  return parts.join(' · ')
}

/**
 * The line under a recently added title: the episodes a series gained ("Season 2 · 3 new
 * episodes"), otherwise when it arrived ("today", "yesterday", "3 days ago", "last week", a date).
 */
export function recentlyAddedLine(
  title: Pick<RecentLibraryTitle, 'addedAt' | 'newEpisodes'>,
  t: Translate,
  now: Date = new Date(),
): string {
  if (title.newEpisodes) {
    return t('homeNewEpisodes', {
      season: title.newEpisodes.seasonNumber,
      count: title.newEpisodes.episodeCount,
    })
  }
  return addedWhen(new Date(title.addedAt), now, t)
}

function addedWhen(added: Date, now: Date, t: Translate): string {
  const days = Math.round((startOfDay(now) - startOfDay(added)) / DAY_MS)
  if (days <= 0) return t('homeAddedToday')
  if (days === 1) return t('homeAddedYesterday')
  if (days < 7) return t('homeAddedDaysAgo', { count: days })
  if (days < 14) return t('homeAddedLastWeek')
  return t('homeAddedOn', { month: added.getMonth() + 1, day: added.getDate() })
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Home's Top rated row is this smart collection, which airfin-core keeps for the library. */
export const TOP_RATED_COLLECTION = 'smart-top-rated'

/** The smart collection's rating threshold (airfin-core's default), for the row's note. */
export const TOP_RATED_MIN = 8
