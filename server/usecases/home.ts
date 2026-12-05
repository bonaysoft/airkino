// Home (home.html): where the member left off and what the drive gained lately. Rows that
// come straight from other lists (requests, the library by rating, TMDB trending) are read
// by the web from those lists.

import { latestEpisodeAddition } from '@server/domain/library-title'
import { isResumable, TICKS_PER_SECOND } from '@server/domain/play-state'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { ContinueWatching, ContinueWatchingItem, RecentLibraryTitles } from '@shared/types'
import type { Deps } from './deps'
import { imageUrl, listLibraryTitles } from './library-titles'
import { getSeasonDetails } from './media'
import type { InProgressRecord } from './ports'
import { listTitleSummaries, summaryValue } from './title-summaries'

/**
 * Films and episodes the member stopped partway through, from the play state Jellyfin clients
 * share, most recently played first. A series appears once, at the episode played last.
 */
export async function listContinueWatching(
  deps: Deps,
  userId: string,
  limit: number,
  language?: string,
): Promise<ContinueWatching> {
  // Episodes of one series collapse into one entry, so read past the limit.
  const records = await deps.playStateRepo.listInProgress(userId, limit * 4)
  const seen = new Set<string>()
  const items: ContinueWatchingItem[] = []
  for (const record of records) {
    const key = `${record.kind === 'movie' ? 'movie' : 'tv'}:${record.tmdbId}`
    if (seen.has(key)) continue
    seen.add(key)
    if (!isResumable(record, record.runtimeTicks)) continue
    items.push(continueWatchingItem(record))
    if (items.length === limit) break
  }
  const titles = items.map((item) => ({
    kind: item.kind === 'movie' ? ('movie' as const) : ('tv' as const),
    tmdbId: item.tmdbId,
  }))
  const reader = { userId, language }
  const summaries = await listTitleSummaries(deps, titles, reader)
  const first = items[0]
  // The stage names the episode in the same language as the series. Only its season is needed.
  const stageSeason =
    first?.kind === 'episode' &&
    first.seasonNumber !== null &&
    summaryValue(summaries.get(buildTmdbMediaKey('tv', first.tmdbId)))
      ? await getSeasonDetails(deps, first.tmdbId, first.seasonNumber, reader).catch(() => null)
      : null
  if (stageSeason) {
    first.episodeTitle =
      stageSeason.episodes.find((episode) => episode.episodeNumber === first.episodeNumber)?.title || first.episodeTitle
  }
  return {
    items: items.map((item, index) => {
      const title = titles[index]
      const summary = summaryValue(summaries.get(buildTmdbMediaKey(title.kind, title.tmdbId)))
      return summary
        ? {
            ...item,
            title: summary.title,
            logoUrl: summary.logoUrl,
            backdropUrl: item.backdropUrl ?? summary.backdropUrl,
          }
        : item
    }),
  }
}

function continueWatchingItem(record: InProgressRecord): ContinueWatchingItem {
  return {
    kind: record.kind,
    tmdbId: record.tmdbId,
    seasonNumber: record.seasonNumber,
    episodeNumber: record.episodeNumber,
    title: record.title,
    episodeTitle: record.episodeTitle,
    backdropUrl: imageUrl(record.backdropPath, 'w1280'),
    stillUrl: imageUrl(record.stillPath, 'w780'),
    positionSeconds: Math.round(record.positionTicks / TICKS_PER_SECOND),
    durationSeconds: record.runtimeTicks ? Math.round(record.runtimeTicks / TICKS_PER_SECOND) : null,
    lastPlayedAt: new Date(record.lastPlayedAt).toISOString(),
  }
}

/**
 * The drive's newest additions, newest first. A series that gained episodes says which season
 * and how many; one that arrived whole reads like a film, by when it was added.
 */
export async function listRecentLibraryTitles(
  deps: Deps,
  limit: number,
  reader?: { userId: string; language?: string },
): Promise<RecentLibraryTitles> {
  const { items } = await listLibraryTitles(deps, { kind: 'all', sort: 'added' })
  const recent = items.slice(0, limit)
  const seriesIds = recent.filter((item) => item.kind === 'tv').map((item) => item.id)
  const [files, summaries] = await Promise.all([
    deps.mediaFilesRepo.listByTitles('series', seriesIds),
    listTitleSummaries(
      deps,
      recent.map(({ kind, id }) => ({ kind, tmdbId: id })),
      reader,
    ),
  ])
  return {
    items: recent.map((item) => ({
      ...item,
      media: summaryValue(summaries.get(item.mediaKey)) ?? item.media,
      newEpisodes: item.kind === 'tv' ? latestEpisodeAddition(files.filter((file) => file.tmdbId === item.id)) : null,
    })),
  }
}
