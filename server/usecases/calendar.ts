// The calendar reads the catalog (ADR 0024): a saved film's releases are dated on its item's card,
// and the episodes of the series a member saved or follows are items with their air dates,
// virtual until held, which the card refresher records. It reads nothing outside D1.

import { buildCalendarEntries, episodeKey, type ScheduledTitle } from '@server/domain/calendar'
import { isAnimation } from '@server/domain/library-title'
import { seriesKey } from '@server/modules/library'
import { buildTmdbMediaKey, parseTmdbMediaKey } from '@shared/media-key'
import type { CalendarEntry, CalendarRange } from '@shared/types'
import type { Deps } from './deps'
import { imageUrl } from './library-titles'

/** The most followed series one calendar reads. */
const MAX_FOLLOWED_SERIES = 500

/**
 * The release and air dates of the member's saved films and series and the series they follow,
 * each marked with whether the library already holds it, or will fetch it once it airs.
 */
export async function listCalendarEntries(
  deps: Deps,
  userId: string,
  input: CalendarRange & { language?: string },
): Promise<CalendarEntry[]> {
  const [marked, following] = await Promise.all([
    deps.memberStateRepo.listMarked(userId, { types: ['Movie', 'Series'], status: 'all' }, null),
    deps.subscriptionsRepo.listForUser(userId, ['series']),
  ])
  const movieItemIds = marked.rows.filter((row) => row.type === 'Movie').map((row) => row.itemId)
  const seriesItemIds = new Set(marked.rows.filter((row) => row.type === 'Series').map((row) => row.itemId))
  const followed = new Set<string>()
  for (const follow of following.slice(0, MAX_FOLLOWED_SERIES)) {
    const title = parseTmdbMediaKey(follow.sourceKey)
    if (title?.kind !== 'tv' || follow.endedAt !== null) continue
    const itemId = await deps.libraryCatalog.find(seriesKey(title.tmdbId))
    if (!itemId) continue
    seriesItemIds.add(itemId)
    followed.add(itemId)
  }
  if (movieItemIds.length === 0 && seriesItemIds.size === 0) return []

  const records = await deps.itemCards.calendar({
    movieItemIds,
    seriesItemIds: [...seriesItemIds],
    from: input.from,
    to: input.to,
  })
  const titles = new Map<string, ScheduledTitle & { episodesHeld: Set<string> }>()
  for (const record of records) {
    const mediaKey = buildTmdbMediaKey(record.kind, record.tmdbId)
    let title = titles.get(record.titleItemId)
    if (!title) {
      const episodesHeld = new Set<string>()
      title = {
        mediaKey,
        kind: record.kind,
        tmdbId: record.tmdbId,
        schedule: {
          title: record.title,
          posterUrl: imageUrl(record.posterPath, 'w342'),
          animation: record.kind === 'tv' && isAnimation(record.genres),
          releases: [],
          episodes: [],
          externalIds: null,
        },
        held: { film: false, episodes: episodesHeld },
        episodesHeld,
        followed: followed.has(record.titleItemId) ? 'all' : new Set<number>(),
        airTimes: new Map<string, string>(),
      }
      titles.set(record.titleItemId, title)
    }
    if (record.kind === 'movie') {
      title.schedule.releases.push({ date: record.date, release: record.release ?? 'theatrical' })
      title.held = { ...title.held, film: record.held }
      continue
    }
    if (record.seasonNumber === null || record.episodeNumber === null) continue
    title.schedule.episodes.push({
      date: record.date,
      seasonNumber: record.seasonNumber,
      episodeNumber: record.episodeNumber,
      episodeTitle: record.episodeTitle,
      seasonFinale: record.seasonFinale,
    })
    const key = episodeKey(record.seasonNumber, record.episodeNumber)
    if (record.held) title.episodesHeld.add(key)
    if (record.airTime) (title.airTimes as Map<string, string>).set(key, record.airTime)
  }
  return buildCalendarEntries([...titles.values()], { from: input.from, to: input.to })
}
