import { createMemoryLibraryCatalog, seriesKey } from '@server/modules/library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { followSeries } from './item-refresh'
import { describeNewSeries } from './media-kinds/video'

vi.mock('./media-kinds/video', async (original) => ({
  ...(await original<typeof import('./media-kinds/video')>()),
  describeNewSeries: vi.fn(),
}))

function followDeps() {
  const libraryCatalog = createMemoryLibraryCatalog()
  const deferred: Array<() => Promise<void>> = []
  const deferRefresh = vi.fn(async () => undefined)
  const deps = {
    libraryCatalog,
    itemCards: { deferRefresh },
    defer: (task: () => Promise<void>) => deferred.push(task),
  } as unknown as Deps
  return { deps, libraryCatalog, deferred, deferRefresh }
}

describe('following a series', () => {
  afterEach(() => vi.restoreAllMocks())

  it('refuses a key that is not a series', async () => {
    await expect(followSeries(followDeps().deps, 'tmdb:movie:603')).rejects.toThrow('Not a series key')
  })

  it('follows a series the catalog knows on its item, refreshing it after the answer', async () => {
    const { deps, libraryCatalog, deferred } = followDeps()
    const [known] = await libraryCatalog.describe({
      collection: 'tvshows',
      items: [{ key: seriesKey(1401), card: { title: 'Game of Thrones' } }],
    })
    expect(await followSeries(deps, 'tmdb:tv:1401')).toBe(known)
    expect(describeNewSeries).not.toHaveBeenCalled()
    expect(deferred).toHaveLength(1)
  })

  it('reads a new series once and records its episodes after the answer [spec: series/follow-new-seasons]', async () => {
    const { deps, deferred, deferRefresh } = followDeps()
    const recordEpisodes = vi.fn(async () => undefined)
    vi.mocked(describeNewSeries).mockResolvedValue({ itemId: 'item-1', recordEpisodes })
    expect(await followSeries(deps, 'tmdb:tv:1402')).toBe('item-1')
    expect(recordEpisodes).not.toHaveBeenCalled()
    for (const task of deferred) await task()
    expect(recordEpisodes).toHaveBeenCalledTimes(1)
    expect(deferRefresh).not.toHaveBeenCalled()
  })

  it('leaves the episodes to the next refresh when reading them fails', async () => {
    const { deps, deferred, deferRefresh } = followDeps()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.mocked(describeNewSeries).mockResolvedValue({
      itemId: 'item-2',
      recordEpisodes: vi.fn(async () => {
        throw new Error('upstream down')
      }),
    })
    await followSeries(deps, 'tmdb:tv:1403')
    for (const task of deferred) await task()
    expect(deferRefresh).toHaveBeenCalledWith('item-2', 0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('item-cards.follow-episodes.failed'))
  })
})
