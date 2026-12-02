// Home (home.html): where the member left off and what the drive gained lately. Rows that
// come straight from other lists (requests, the library by rating, TMDB trending) are read
// by the web from those lists.

import { latestEpisodeAddition } from '@server/domain/library-title'
import { isResumable, TICKS_PER_SECOND } from '@server/domain/play-state'
import type { ContinueWatching, ContinueWatchingItem, RecentLibraryTitles } from '@shared/types'
import type { Deps } from './deps'
import { imageUrl, listLibraryTitles } from './library-titles'
import type { InProgressRecord } from './ports'

/**
 * Films and episodes the member stopped partway through, from the play state Jellyfin clients
 * share, most recently played first. A series appears once, at the episode played last.
 */
export async function listContinueWatching(deps: Deps, userId: string, limit: number): Promise<ContinueWatching> {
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
  return { items }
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
export async function listRecentLibraryTitles(deps: Deps, limit: number): Promise<RecentLibraryTitles> {
  const { items } = await listLibraryTitles(deps, { kind: 'all', sort: 'added' })
  const recent = items.slice(0, limit)
  const seriesIds = recent.filter((item) => item.kind === 'tv').map((item) => item.id)
  const files = await deps.mediaFilesRepo.listByTitles('series', seriesIds)
  return {
    items: recent.map((item) => ({
      ...item,
      newEpisodes: item.kind === 'tv' ? latestEpisodeAddition(files.filter((file) => file.tmdbId === item.id)) : null,
    })),
  }
}
