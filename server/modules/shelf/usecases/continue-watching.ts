// Home's Continue watching: where the member left off, from the play state Jellyfin clients share.

import { imageUrl, titleCards } from '@server/modules/library'
import { buildTmdbMediaKey } from '@shared/media-key'
import type { ContinueWatching, ContinueWatchingItem } from '@shared/types/shelf'
import { isResumable, TICKS_PER_SECOND } from '../domain/play-state'
import type { InProgressRecord } from '../ports'
import type { ShelfDeps } from './deps'

/**
 * Films and episodes the member stopped partway through, from the play state Jellyfin clients
 * share, most recently played first. A series appears once, at the episode played last.
 */
export async function listContinueWatching(deps: ShelfDeps, userId: string, limit: number): Promise<ContinueWatching> {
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
  const summaries = await titleCards(deps, titles)
  return {
    items: items.map((item, index) => {
      const title = titles[index]
      const summary = summaries.get(buildTmdbMediaKey(title.kind, title.tmdbId))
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
