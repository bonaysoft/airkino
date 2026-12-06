// The one card refresher (ADR 0024): it reads the cards of the catalog's works again, one pass at
// a time under a lease, a batch at a time and never while AirMeta cools down; daily for a series
// still airing, whose episodes it records for the calendar. It also makes the items a follow or a
// download needs, and removes the virtual ones nothing needs any more.

import { MetadataBusyError, UpstreamNotFoundError } from '@server/kernel/errors'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import { parseTmdbMediaKey } from '@shared/media-key'
import { seriesKey } from '../domain/item-keys'
import type { DueItem, UnreferencedItem } from '../ports'
import type { LibraryDeps } from './deps'
import { describeNewSeries, kindOfItem } from './kinds'
import { claimMetadataRead } from './metadata-read-lease'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** The refresher's lane in `leases`: one pass at a time across the instance. */
const REFRESH_LANE = 'item-cards:refresh'
/** A virtual work nothing needs is kept this long, so a page that just made it can still use it. */
const ORPHAN_GRACE_MS = DAY_MS
const ORPHAN_BATCH = 50
/** How many pages of candidates one sweep reads. */
const ORPHAN_PAGES = 5

/** The item a member follows a series on, made with its card when the catalog does not know it. */
export function followedSeriesItem(deps: LibraryDeps, subjectKey: string): Promise<string> {
  return deps.mediaKinds.video.library.itemOf(deps, subjectKey)
}

/**
 * The item a member starts following a series on, with the episodes the calendar shows. A series
 * the catalog does not know is read once, card and episodes; one it knows is refreshed soon.
 */
export async function followSeries(deps: LibraryDeps, subjectKey: string): Promise<string> {
  const title = parseTmdbMediaKey(subjectKey)
  if (title?.kind !== 'tv') throw new Error(`Not a series key: ${subjectKey}`)
  const known = await deps.libraryCatalog.find(seriesKey(title.tmdbId))
  if (known) {
    refreshTitleSoon(deps, subjectKey)
    return known
  }
  const series = await describeNewSeries(deps, title.tmdbId)
  deps.defer?.(async () => {
    try {
      await series.recordEpisodes()
    } catch (error) {
      // The refresher's next pass reads the series again, its episodes with it.
      await deps.itemCards.deferRefresh(series.itemId, 0)
      console.warn(
        JSON.stringify({
          event: 'item-cards.follow-episodes.failed',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  })
  return series.itemId
}

export interface RefreshWindow {
  /** A card read before this is due. */
  before: number
  /** A series still airing, and its held episodes, read before this is due. */
  airingBefore: number
}

/**
 * Reads the due cards again, at most `limit`, oldest first; with `itemIds`, those items whether
 * due or not. One pass runs at a time, and none while AirMeta cools down; a busy answer stops the
 * pass. A failed read puts the item off for an hour (a day when the source has no such work).
 */
export async function refreshItemCards(
  deps: LibraryDeps,
  window: RefreshWindow,
  limit: number,
  itemIds?: readonly string[],
): Promise<{ refreshed: number; failed: number; due: number }> {
  const none = { refreshed: 0, failed: 0, due: 0 }
  if ((await metadataCooldownUntil(deps, Date.now())) !== null) return none
  const release = await claimMetadataRead(deps.leases, REFRESH_LANE)
  if (!release) return none
  try {
    const items = await deps.itemCards.listDue({ ...window, itemIds }, limit)
    let refreshed = 0
    let failed = 0
    for (const item of items) {
      if ((await metadataCooldownUntil(deps, Date.now())) !== null) break
      try {
        await kindOf(deps, item).refresh(deps, item)
        refreshed += 1
      } catch (error) {
        if (await noteMetadataBusy(deps, error, Date.now())) break
        if (error instanceof MetadataBusyError) break
        failed += 1
        await deps.itemCards.deferRefresh(item.itemId, retryAt(item, window, error))
        console.warn(
          JSON.stringify({
            event: 'item-cards.refresh.failed',
            mediaKey: item.mediaKey,
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          }),
        )
      }
    }
    return { refreshed, failed, due: items.length }
  } finally {
    await release()
  }
}

/**
 * Reads a work's card (and a series' episodes) in the background, right after a member saved or
 * followed it, so its calendar days appear without waiting for the next pass.
 */
export function refreshTitleSoon(deps: LibraryDeps, mediaKey: string): void {
  const title = parseTmdbMediaKey(mediaKey)
  if (title?.kind !== 'tv' || !deps.defer) return
  deps.defer(async () => {
    try {
      const card = (await deps.itemCards.titleCards([title])).get(mediaKey)
      if (!card) return
      const now = Date.now()
      await refreshItemCards(deps, { before: now, airingBefore: now }, 1, [card.itemId])
    } catch (error) {
      console.warn(
        JSON.stringify({
          event: 'item-cards.refresh-soon.failed',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  })
}

/**
 * Makes the item of a film or a series a download was started for, with its card, in the
 * background: what the download will be filed under, named on the task list meanwhile.
 */
export function describeTitleSoon(deps: LibraryDeps, mediaKey: string): void {
  if (!parseTmdbMediaKey(mediaKey) || !deps.defer) return
  deps.defer(async () => {
    try {
      await deps.mediaKinds.video.library.itemOf(deps, mediaKey)
    } catch (error) {
      if (await noteMetadataBusy(deps, error, Date.now())) return
      console.warn(
        JSON.stringify({
          event: 'item-cards.describe.failed',
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  })
}

/**
 * Removes virtual works nothing needs any more: the library holds none of it, no request names any
 * of it, and the keepers (a member's marks and lists on the shelf, a live subscription that follows
 * it or has handled any of it) keep none of it.
 */
export async function removeUnreferencedItems(deps: LibraryDeps, now = Date.now()): Promise<number> {
  let removed = 0
  let after: UnreferencedItem | null = null
  // Works another module keeps stay candidates, so later pages are read past them, a few at most.
  for (let page = 0; page < ORPHAN_PAGES && removed < ORPHAN_BATCH; page += 1) {
    const candidates = await deps.itemCards.listUnreferenced(now - ORPHAN_GRACE_MS, ORPHAN_BATCH, after)
    if (candidates.length === 0) break
    const kept = await deps.itemKeepers.keptItems(candidates.map(({ itemId }) => itemId))
    const unneeded = candidates.filter(({ itemId }) => !kept.has(itemId))
    await deps.itemCards.remove(unneeded.map(({ itemId }) => itemId))
    removed += unneeded.length
    if (candidates.length < ORPHAN_BATCH) break
    after = candidates.at(-1) ?? null
  }
  return removed
}

function kindOf(deps: LibraryDeps, item: DueItem) {
  const kind = kindOfItem(deps.mediaKinds.library, item.mediaKey)
  if (!kind) throw new Error(`No media kind reads ${item.mediaKey}`)
  return kind
}

/**
 * The `refreshedAt` that makes a failed item due again after its retry delay. A series and its
 * episodes are due daily while airing, so they are dated against that window.
 */
function retryAt(item: DueItem, window: RefreshWindow, error: unknown): number {
  const delay = error instanceof UpstreamNotFoundError ? DAY_MS : HOUR_MS
  const airing = item.key.type === 'Series' || item.key.type === 'Episode'
  return (airing ? window.airingBefore : window.before) + delay
}
