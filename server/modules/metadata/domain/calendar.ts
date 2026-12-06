/**
 * Calendar rules: which dated events of a user's library titles fall in a range,
 * and how they are grouped and ordered.
 */
import type { MediaKind } from '@shared/types/common'
import type { CalendarEntry, CalendarEntryStatus, CalendarMovieRelease, CalendarRange } from '@shared/types/metadata'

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
  /** The series' TheTVDB and IMDb ids, read with its episodes; null for a film or a series without any. */
  externalIds: { tvdb: number | null; imdb: string | null } | null
  /** Episode air instants by `episodeKey`, cached alongside the schedule when TVmaze was checked. */
  airTimes?: Record<string, string>
  /** True when the series has ended or the film's releases are in the past; refreshed less often. */
  ended?: boolean
  /** Last date included in a combined active-season read. */
  coveredThrough?: string
}

export interface ScheduledTitle {
  mediaKey: string
  kind: MediaKind
  tmdbId: number
  schedule: MediaSchedule
  /** What the library already holds: the film, or a series' episodes as `s<season>e<episode>`. */
  held: { film: boolean; episodes: ReadonlySet<string> }
  /** Seasons the member follows; `'all'` follows every season. Always empty for a film. */
  followed: ReadonlySet<number> | 'all'
  /** Episode air instants by `episodeKey`; an episode not in it has no known time. */
  airTimes: ReadonlyMap<string, string>
}

/** The key `held.episodes` uses for one episode. */
export function episodeKey(seasonNumber: number, episodeNumber: number): string {
  return `s${seasonNumber}e${episodeNumber}`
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

function toEntries({ mediaKey, kind, tmdbId, schedule, held, followed, airTimes }: ScheduledTitle): CalendarEntry[] {
  const base = { mediaKey, tmdbId, title: schedule.title, posterUrl: schedule.posterUrl }
  if (kind === 'movie') {
    const status: CalendarEntryStatus = held.film ? 'available' : 'saved'
    return schedule.releases.map((release) => ({
      ...base,
      status,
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
    status: episodeStatus(held.episodes, followed, episode.seasonNumber, episode.episodeNumber),
    ...episode,
    airTime: airTimes.get(episodeKey(episode.seasonNumber, episode.episodeNumber)) ?? null,
  }))
}

function episodeStatus(
  held: ReadonlySet<string>,
  followed: ReadonlySet<number> | 'all',
  seasonNumber: number,
  episodeNumber: number,
): CalendarEntryStatus {
  if (held.has(episodeKey(seasonNumber, episodeNumber))) return 'available'
  return followed === 'all' || followed.has(seasonNumber) ? 'following' : 'saved'
}

/** Whole days from `from` to `to`, counting both ends. */
export function calendarRangeDays(range: CalendarRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1
}
