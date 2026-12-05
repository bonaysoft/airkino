import { buildCalendarEntries, episodeKey, type ScheduledTitle } from '@server/domain/calendar'
import { parseTmdbMediaKey } from '@shared/media-key'
import type { CalendarEntry, CalendarRange } from '@shared/types'
import { type DeferCalendarRefresh, readCalendarSchedules } from './calendar-schedules'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonRecords, isOn } from './metadata-addon-state'
import { readStoredTitleSummaries } from './title-summaries'

/** The most followed requests one calendar reads. */
const MAX_FOLLOWED_REQUESTS = 500

interface CalendarTitle {
  mediaKey: string
  kind: 'movie' | 'tv'
  tmdbId: number
  /** Seasons followed; null in the set follows the whole series. */
  followed: Set<number | null>
}

/**
 * The release and air dates of the user's saved films and series and the series they follow,
 * each marked with whether the library already holds it, or will fetch it once it airs.
 */
export async function listCalendarEntries(
  deps: Deps,
  userId: string,
  input: CalendarRange & { language?: string },
  defer?: DeferCalendarRefresh,
  now = Date.now(),
): Promise<CalendarEntry[]> {
  const titles = await calendarTitles(deps, userId)
  if (titles.length === 0) return []

  const source = await resolveSourceTarget(deps, 'tmdb', { userId, language: input.language })
  const range = { from: input.from, to: input.to }
  const schedules = await readCalendarSchedules(deps, source, titles, range, defer ?? deps.defer, now)
  const inRange = ({ date }: { date: string }) => date >= range.from && date <= range.to
  const airing = titles.flatMap((title) => {
    const schedule = schedules.get(title.mediaKey)
    if (!schedule) return []
    const releases = schedule.releases.filter(inRange)
    const episodes = schedule.episodes.filter(inRange)
    return releases.length > 0 || episodes.length > 0
      ? [{ ...title, schedule: { ...schedule, releases, episodes } }]
      : []
  })
  if (airing.length === 0) return []

  const movieIds = airing.filter((title) => title.kind === 'movie').map((title) => title.tmdbId)
  const seriesIds = airing.filter((title) => title.kind === 'tv').map((title) => title.tmdbId)
  const [movieFiles, episodeFiles, summaries] = await Promise.all([
    movieIds.length > 0 ? deps.mediaFilesRepo.listByTitles('movie', movieIds) : Promise.resolve([]),
    seriesIds.length > 0 ? deps.mediaFilesRepo.listByTitles('series', seriesIds) : Promise.resolve([]),
    readStoredTitleSummaries(
      deps,
      source,
      airing.map((title) => title.mediaKey),
    ),
  ])
  const heldFilms = new Set(movieFiles.map((file) => file.tmdbId))
  const heldEpisodes = new Map<number, Set<string>>()
  for (const file of episodeFiles) {
    if (file.seasonNumber === null || file.episodeNumber === null) continue
    const held = heldEpisodes.get(file.tmdbId) ?? new Set<string>()
    held.add(episodeKey(file.seasonNumber, file.episodeNumber))
    heldEpisodes.set(file.tmdbId, held)
  }

  const scheduled = airing.map((title): Omit<ScheduledTitle, 'airTimes'> => {
    const summary = summaries.get(title.mediaKey)
    const schedule = summary
      ? { ...title.schedule, title: summary.title, posterUrl: summary.posterUrl }
      : title.schedule
    return {
      mediaKey: title.mediaKey,
      kind: title.kind,
      tmdbId: title.tmdbId,
      schedule,
      held: {
        film: title.kind === 'movie' && heldFilms.has(title.tmdbId),
        episodes: (title.kind === 'tv' && heldEpisodes.get(title.tmdbId)) || new Set(),
      },
      followed: title.followed.has(null)
        ? 'all'
        : new Set([...title.followed].filter((season): season is number => season !== null)),
    }
  })
  return buildCalendarEntries(await withAirTimes(deps, scheduled), range)
}

/**
 * Uses the air times cached alongside each series' schedule when AirMeta serves TVmaze.
 */
async function withAirTimes(deps: Deps, scheduled: Array<Omit<ScheduledTitle, 'airTimes'>>): Promise<ScheduledTitle[]> {
  const none = new Map<string, string>()
  const hasCachedTimes = scheduled.some(
    (title) => title.schedule.airTimes && Object.keys(title.schedule.airTimes).length > 0,
  )
  const tvmazeAvailable = hasCachedTimes ? isOn('tvmaze', (await addonRecords(deps)).get('tvmaze'), true) : false
  if (!tvmazeAvailable) return scheduled.map((title) => ({ ...title, airTimes: none }))
  return scheduled.map((title) => ({
    ...title,
    airTimes: title.schedule.airTimes ? new Map(Object.entries(title.schedule.airTimes)) : none,
  }))
}

/** Saved or watched films and series, then followed series, each title once. */
async function calendarTitles(deps: Deps, userId: string): Promise<CalendarTitle[]> {
  const [rows, following] = await Promise.all([
    deps.libraryRepo.listAll(userId),
    deps.requestsRepo.list({
      requestedByUserId: userId,
      group: 'following',
      page: 1,
      pageSize: MAX_FOLLOWED_REQUESTS,
    }),
  ])
  const titles = new Map<string, CalendarTitle>()
  for (const row of rows) {
    if (row.kind !== 'movie' && row.kind !== 'tv') continue
    if (!row.savedAt && !row.watchedAt) continue
    if (!row.tmdbId) throw new Error(`Library item ${row.id} is missing tmdb_id.`)
    titles.set(row.mediaKey, { mediaKey: row.mediaKey, kind: row.kind, tmdbId: row.tmdbId, followed: new Set() })
  }
  for (const request of following.items) {
    const parsed = parseTmdbMediaKey(request.mediaKey)
    if (parsed?.kind !== 'tv') continue
    const title = titles.get(request.mediaKey) ?? {
      mediaKey: request.mediaKey,
      kind: 'tv',
      tmdbId: parsed.tmdbId,
      followed: new Set(),
    }
    title.followed.add(request.seasonNumber)
    titles.set(request.mediaKey, title)
  }
  return [...titles.values()]
}
