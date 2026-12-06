import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { SWEEP_PAGE, SWEEP_PAGES, sweepUnneededWorks } from './item-sweep'

const NOW = 100_000_000
const DAY = 86_400_000

type Work = { itemId: string; mediaKey: string; createdAt: number }

/** A library of virtual works, oldest first, and the modules that keep some of them. */
function setup(works: Work[], kept: { shelf?: string[]; requests?: string[]; subscriptions?: string[] } = {}) {
  const library = [...works]
  const keeper = (ids: string[] = []) => ({
    keptItems: vi.fn(async (itemIds: readonly string[]) => new Set(itemIds.filter((id) => ids.includes(id)))),
  })
  const itemCards = {
    listUnreferenced: vi.fn(
      async (createdBefore: number, limit: number, after?: Pick<Work, 'itemId' | 'createdAt'> | null) =>
        library
          .filter((work) => work.createdAt < createdBefore)
          .filter(
            (work) =>
              !after ||
              work.createdAt > after.createdAt ||
              (work.createdAt === after.createdAt && work.itemId > after.itemId),
          )
          .slice(0, limit),
    ),
    remove: vi.fn(async (itemIds: readonly string[]) => {
      for (const id of itemIds)
        library.splice(
          library.findIndex((work) => work.itemId === id),
          1,
        )
    }),
  }
  const deps = {
    itemCards,
    siteSettings: createMemorySiteSettings(),
    memberRowsRepo: keeper(kept.shelf),
    requestsRepo: keeper(kept.requests),
    subscriptionsRepo: keeper(kept.subscriptions),
  }
  return { deps: deps as unknown as Deps, fakes: deps, library }
}

const work = (itemId: string, createdAt: number): Work => ({ itemId, mediaKey: `tmdb:movie:${createdAt}`, createdAt })

describe('the sweep of works nothing needs', () => {
  it('removes the works no module keeps, asking each module only of what the ones before did not keep', async () => {
    const { deps, fakes, library } = setup(
      [work('saved', 1), work('requested', 2), work('followed', 3), work('none', 4)],
      {
        shelf: ['saved'],
        requests: ['requested'],
        subscriptions: ['followed'],
      },
    )
    expect(await sweepUnneededWorks(deps, NOW)).toBe(1)
    expect(library.map((item) => item.itemId)).toEqual(['saved', 'requested', 'followed'])
    expect(fakes.itemCards.listUnreferenced).toHaveBeenCalledWith(NOW - DAY, SWEEP_PAGE, null)
    expect(fakes.memberRowsRepo.keptItems).toHaveBeenCalledWith(['saved', 'requested', 'followed', 'none'])
    expect(fakes.requestsRepo.keptItems).toHaveBeenCalledWith(['requested', 'followed', 'none'])
    expect(fakes.subscriptionsRepo.keptItems).toHaveBeenCalledWith(['followed', 'none'])
    // It reached the newest, so the next run starts again from the oldest.
    expect(await deps.siteSettings.get('item_sweep_after')).toBeNull()
  })

  it('keeps a work made within the last day, and asks no module when nothing is listed', async () => {
    const { deps, fakes, library } = setup([work('new', NOW - DAY + 1)])
    expect(await sweepUnneededWorks(deps, NOW)).toBe(0)
    expect(library).toHaveLength(1)
    expect(fakes.memberRowsRepo.keptItems).not.toHaveBeenCalled()
  })

  it('The sweep of works nothing needs reaches them however many kept works come first [spec: library/sweep-reaches-every-work]', async () => {
    // More kept works than one run reads, all older than a work nothing needs.
    const keptWorks = Array.from({ length: SWEEP_PAGE * SWEEP_PAGES + 30 }, (_, index) => work(`kept-${index}`, index))
    const { deps, fakes, library } = setup([...keptWorks, work('orphan', 10_000)], {
      shelf: keptWorks.map((item) => item.itemId),
    })
    let runs = 0
    while (library.some((item) => item.itemId === 'orphan') && runs < 10) {
      await sweepUnneededWorks(deps, NOW)
      runs += 1
    }
    expect(runs).toBe(2)
    expect(library.map((item) => item.itemId)).toEqual(keptWorks.map((item) => item.itemId))
    // One run reads a bounded number of pages.
    expect(fakes.itemCards.listUnreferenced).toHaveBeenCalledTimes(SWEEP_PAGES + 1)
    expect(fakes.itemCards.listUnreferenced.mock.calls[SWEEP_PAGES]?.[2]).toEqual({
      itemId: `kept-${SWEEP_PAGE * SWEEP_PAGES - 1}`,
      createdAt: SWEEP_PAGE * SWEEP_PAGES - 1,
    })
  })

  it('goes on where the last run stopped, and starts again from the oldest past the newest', async () => {
    const keptWorks = Array.from({ length: SWEEP_PAGE * SWEEP_PAGES }, (_, index) => work(`kept-${index}`, index))
    const { deps, fakes } = setup(keptWorks, { shelf: keptWorks.map((item) => item.itemId) })
    await sweepUnneededWorks(deps, NOW)
    expect(await deps.siteSettings.get('item_sweep_after')).toEqual({
      itemId: `kept-${SWEEP_PAGE * SWEEP_PAGES - 1}`,
      createdAt: SWEEP_PAGE * SWEEP_PAGES - 1,
    })
    await sweepUnneededWorks(deps, NOW)
    expect(await deps.siteSettings.get('item_sweep_after')).toBeNull()
    await sweepUnneededWorks(deps, NOW)
    expect(fakes.itemCards.listUnreferenced.mock.calls.at(-SWEEP_PAGES)?.[2]).toBeNull()
  })
})
