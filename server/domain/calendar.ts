/**
 * Calendar rules: which dated events of a user's library titles fall in a range,
 * and how they are grouped and ordered.
 */
import type { CalendarEntry, CalendarMovieRelease, CalendarRange, MediaKind } from '@shared/types'

/** A title's dated releases (films) or episodes (series), as read from the catalog. */
export interface MediaSchedule {
  title: string
  posterUrl: string | null
  /** The series is animated. Always false for films. */
  animation: boolean
  releases: Array<{ date: string; release: CalendarMovieRelease }>
  episodes: Array<{
    date: string
    seasonNumber: number
    episodeNumber: number
    episodeTitle: string | null
    seasonFinale: boolean
  }>
}

export interface ScheduledTitle {
  mediaKey: string
  kind: MediaKind
  tmdbId: number
  schedule: MediaSchedule
}

export function buildCalendarEntries(titles: ScheduledTitle[], range: CalendarRange): CalendarEntry[] {
  return titles
    .flatMap(toEntries)
    .filter((entry) => entry.date >= range.from && entry.date <= range.to)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
}

function toEntries({ mediaKey, kind, tmdbId, schedule }: ScheduledTitle): CalendarEntry[] {
  const base = { mediaKey, tmdbId, title: schedule.title, posterUrl: schedule.posterUrl }
  if (kind === 'movie') {
    return schedule.releases.map((release) => ({
      ...base,
      id: `${mediaKey}:${release.release}`,
      type: 'release',
      kind: 'movie',
      date: release.date,
      release: release.release,
    }))
  }
  return schedule.episodes.map((episode) => ({
    ...base,
    id: `${mediaKey}:s${episode.seasonNumber}e${episode.episodeNumber}`,
    type: 'episode',
    kind: schedule.animation ? 'animation' : 'series',
    ...episode,
  }))
}

/** Whole days from `from` to `to`, counting both ends. */
export function calendarRangeDays(range: CalendarRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1
}
