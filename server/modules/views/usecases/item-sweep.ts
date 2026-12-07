import { listUnneededWorks, removeWorks, type UnreferencedItem } from '@server/modules/library'
import type { Deps } from './deps'

export const SWEEP_PAGE = 50
export const SWEEP_PAGES = 5
export const SWEEP_REMOVALS_WITHIN_QUERY_LIMIT = 50

function keepers(deps: Deps) {
  return [deps.memberRowsRepo, deps.requestsRepo, deps.subscriptionsRepo]
}

async function keptOf(deps: Deps, itemIds: readonly string[]): Promise<Set<string>> {
  const kept = new Set<string>()
  for (const keeper of keepers(deps)) {
    const rest = itemIds.filter((itemId) => !kept.has(itemId))
    if (rest.length === 0) break
    for (const itemId of await keeper.keptItems(rest)) kept.add(itemId)
  }
  return kept
}

export async function sweepUnneededWorks(deps: Deps, now = Date.now()): Promise<number> {
  let after: Pick<UnreferencedItem, 'itemId' | 'createdAt'> | null = await deps.siteSettings.get('item_sweep_after')
  let removed = 0
  for (let page = 0; page < SWEEP_PAGES && removed < SWEEP_REMOVALS_WITHIN_QUERY_LIMIT; page += 1) {
    const candidates = await listUnneededWorks(deps, now, SWEEP_PAGE, after)
    const kept = await keptOf(
      deps,
      candidates.map(({ itemId }) => itemId),
    )
    const unneeded: string[] = []
    let read = 0
    for (const { itemId } of candidates) {
      if (!kept.has(itemId)) {
        if (removed + unneeded.length >= SWEEP_REMOVALS_WITHIN_QUERY_LIMIT) break
        unneeded.push(itemId)
      }
      read += 1
    }
    await removeWorks(deps, unneeded)
    removed += unneeded.length
    const last = candidates[read - 1]
    after =
      read === candidates.length && candidates.length < SWEEP_PAGE
        ? null
        : last
          ? { itemId: last.itemId, createdAt: last.createdAt }
          : after
    if (after) await deps.siteSettings.set('item_sweep_after', after, now)
    else await deps.siteSettings.delete(['item_sweep_after'], now)
    if (!after) break
  }
  return removed
}
