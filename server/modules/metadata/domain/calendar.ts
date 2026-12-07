import type { MediaKind } from '@shared/types/common'
import type { CalendarEntry, CalendarEntryStatus, CalendarMovieRelease, CalendarRange } from '@shared/types/metadata'

export interface MediaSchedule {
  title: string
  posterUrl: string | null
  animation: boolean
  releases: Array<{ date: string; release: CalendarMovieRelease }>
  episodes: Array<{
    date: string
    seasonNumber: number
    episodeNumber: number
    episodeTitle: string | null
    seasonFinale: boolean
  }>
  externalIds: { tvdb: number | null; imdb: string | null } | null
  airTimes?: Record<string, string>
  ended?: boolean
  coveredThrough?: string
}

export interface ScheduledTitle {
  mediaKey: string
  kind: MediaKind
  tmdbId: number
  schedule: MediaSchedule
  held: { film: boolean; episodes: ReadonlySet<string> }
  followed: ReadonlySet<number> | 'all'
  airTimes: ReadonlyMap<string, string>
}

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

export function calendarRangeDays(range: CalendarRange): number {
  return Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86_400_000) + 1
}
