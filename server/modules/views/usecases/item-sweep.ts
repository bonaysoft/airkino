// The sweep of virtual works nothing needs (ADR 0025, Consequences). The library lists the works
// it holds no part of, each module that refers to works says which of them it keeps, and the
// library removes the rest. The library does not know those modules, so the sweep runs here.
import { listUnneededWorks, removeWorks, type UnreferencedItem } from '@server/modules/library'
import type { Deps } from './deps'

/** How many candidates one page reads. */
export const SWEEP_PAGE = 50
/** How many pages one run reads at most. */
export const SWEEP_PAGES = 5
/**
 * How many works one run removes at most. Removing a work costs several D1 queries, and the run
 * shares its step with the metadata refresh, so it stays within a Worker's query limit.
 */
export const SWEEP_REMOVALS = 50

/** The modules that refer to works, each asked only of what the ones before it did not keep. */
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

/**
 * Removes the virtual works nothing needs any more: the library holds none of it, and no member's
 * marks or lists, no request and no live subscription keeps any of it.
 *
 * One run reads at most SWEEP_PAGES pages of SWEEP_PAGE candidates (250 rows) and removes at most
 * SWEEP_REMOVALS works (50). It goes on from where the last one stopped, saving its place after
 * each page, so works that are kept, however many come first, do not keep it from the ones after
 * them, and a run that fails goes on from the last page it finished. Past the newest work the next
 * run starts again from the oldest. Returns how many works it removed.
 */
export async function sweepUnneededWorks(deps: Deps, now = Date.now()): Promise<number> {
  let after: Pick<UnreferencedItem, 'itemId' | 'createdAt'> | null = await deps.siteSettings.get('item_sweep_after')
  let removed = 0
  for (let page = 0; page < SWEEP_PAGES && removed < SWEEP_REMOVALS; page += 1) {
    const candidates = await listUnneededWorks(deps, now, SWEEP_PAGE, after)
    const kept = await keptOf(
      deps,
      candidates.map(({ itemId }) => itemId),
    )
    // Candidates are taken in order until the run's removals are spent; the rest wait for the next run.
    const unneeded: string[] = []
    let read = 0
    for (const { itemId } of candidates) {
      if (!kept.has(itemId)) {
        if (removed + unneeded.length >= SWEEP_REMOVALS) break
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
