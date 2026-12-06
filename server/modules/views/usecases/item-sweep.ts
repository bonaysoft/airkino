// The sweep of virtual works nothing needs (ADR 0025, Consequences). The library lists the works
// it holds no part of, each module that refers to works says which of them it keeps, and the
// library removes the rest. The library does not know those modules, so the sweep runs here.
import { listUnneededWorks, removeWorks, type UnreferencedItem } from '@server/modules/library'
import type { Deps } from './deps'

/** How many candidates one page reads. */
export const SWEEP_PAGE = 50
/** How many pages one run reads at most, so a run reads a bounded number of rows. */
export const SWEEP_PAGES = 5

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
 * marks or lists, no request and no live subscription keeps any of it. A run goes on from where
 * the last one stopped and reads at most a few pages, so works that are kept, however many come
 * first, do not keep it from the ones after them; past the newest it starts again from the oldest.
 * Returns how many works it removed.
 */
export async function sweepUnneededWorks(deps: Deps, now = Date.now()): Promise<number> {
  let after: Pick<UnreferencedItem, 'itemId' | 'createdAt'> | null = await deps.siteSettings.get('item_sweep_after')
  let removed = 0
  for (let page = 0; page < SWEEP_PAGES; page += 1) {
    const candidates = await listUnneededWorks(deps, now, SWEEP_PAGE, after)
    const kept = await keptOf(
      deps,
      candidates.map(({ itemId }) => itemId),
    )
    const unneeded = candidates.filter(({ itemId }) => !kept.has(itemId)).map(({ itemId }) => itemId)
    await removeWorks(deps, unneeded)
    removed += unneeded.length
    const last = candidates.at(-1)
    after = candidates.length < SWEEP_PAGE || !last ? null : { itemId: last.itemId, createdAt: last.createdAt }
    if (!after) break
  }
  if (after) await deps.siteSettings.set('item_sweep_after', after, now)
  else await deps.siteSettings.delete(['item_sweep_after'], now)
  return removed
}
