import { MetadataBusyError, UpstreamNotFoundError } from '@server/kernel/errors'
import { createMemoryLeases, createMemorySiteSettings } from '@server/modules/platform'
import { memoryItemCards } from '@server/test-support/item-cards'
import { testMediaKinds } from '@server/test-support/media-kinds'
import { describe, expect, it, vi } from 'vitest'
import { bookKey, movieKey } from '../domain/item-keys'
import type { DueItem, UnreferencedItem } from '../ports'
import type { LibraryDeps as Deps } from './deps'
import { describeTitleSoon, refreshItemCards, refreshTitleSoon, removeUnreferencedItems } from './item-refresh'
import { titleCard, titleCards } from './title-cards'

const window = { before: 1_000, airingBefore: 2_000 }

function depsWith(overrides: Record<string, unknown> = {}) {
  const jobs: Array<() => Promise<void>> = []
  const itemCards = {
    ...memoryItemCards([{ kind: 'tv', id: 7, title: 'Severance', posterUrl: '/severance.jpg' }]),
    listDue: vi.fn(async (): Promise<DueItem[]> => []),
    deferRefresh: vi.fn(async () => {}),
    listUnreferenced: vi.fn(
      async (_createdBefore: number, _limit: number, _after?: unknown) => [] as UnreferencedItem[],
    ),
    remove: vi.fn(async () => {}),
  }
  const mediaProvider = {
    summary: vi.fn(async () => ({ id: 1, kind: 'movie', title: 'Read once' })),
    details: vi.fn(async () => ({ kind: 'movie', title: 'Film', releaseYear: '2026', rating: null, ids: {} })),
    titleFacts: vi.fn(async () => ({ collectionId: null })),
    schedule: vi.fn(async () => ({ releases: [{ date: '2026-12-18', release: 'digital' }], episodes: [] })),
  }
  const libraryCatalog = {
    knows: vi.fn(async () => false),
    describe: vi.fn(async () => ['item']),
    refreshCard: vi.fn(async () => true),
  }
  const deps = {
    siteSettings: createMemorySiteSettings(),
    leases: createMemoryLeases(),
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tmdb', providers: async () => ['tmdb'] },
    defer: (job: () => Promise<void>) => jobs.push(job),
    itemCards,
    mediaProvider,
    libraryCatalog,
    bookProvider: { details: vi.fn() },
    composedBooks: { read: vi.fn(async () => null) },
    itemKeepers: { keptItems: vi.fn(async () => new Set(['c'])) },
    ...overrides,
    mediaKinds: testMediaKinds,
  } as unknown as Deps
  return { deps, jobs, itemCards, mediaProvider, libraryCatalog }
}

describe('cards on items', () => {
  it('lists the cards of known titles from D1 and leaves out the rest, reading no source', async () => {
    const { deps, mediaProvider } = depsWith()
    const cards = await titleCards(deps, [
      { kind: 'tv', tmdbId: 7 },
      { kind: 'movie', tmdbId: 8 },
    ])
    expect([...cards.keys()]).toEqual(['tmdb:tv:7'])
    expect(cards.get('tmdb:tv:7')).toMatchObject({
      title: 'Severance',
      posterUrl: 'https://image.tmdb.org/t/p/w342/severance.jpg',
    })
    expect(await titleCards(deps, [])).toEqual(new Map())
    expect(mediaProvider.summary).not.toHaveBeenCalled()
  })

  it("reads one title's card from its item, and reads no source for a title the catalog lacks", async () => {
    const { deps, mediaProvider } = depsWith()
    await expect(titleCard(deps, { kind: 'tv', tmdbId: 7 })).resolves.toMatchObject({ title: 'Severance' })
    await expect(titleCard(deps, { kind: 'movie', tmdbId: 1 })).rejects.toThrow('tmdb:movie:1 is not in the catalog.')
    expect(mediaProvider.summary).not.toHaveBeenCalled()
  })
})

describe('the card refresher', () => {
  it('puts a work the source does not have off for a day', async () => {
    const { deps, itemCards, mediaProvider } = depsWith()
    itemCards.listDue.mockResolvedValueOnce([
      { itemId: 'gone', key: movieKey(9), mediaKey: 'tmdb:movie:9', refreshedAt: null },
    ])
    mediaProvider.details.mockRejectedValueOnce(new UpstreamNotFoundError('gone'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(refreshItemCards(deps, window, 10)).resolves.toEqual({ refreshed: 0, failed: 1, due: 1 })
    expect(itemCards.deferRefresh).toHaveBeenCalledWith('gone', window.before + 86_400_000)
    warn.mockRestore()
  })

  it('reads a book again through its kind', async () => {
    const { deps, itemCards, libraryCatalog } = depsWith({
      composedBooks: {
        read: vi.fn(async () => ({ title: 'Matilda', authors: ['Roald Dahl'], subjects: [], covers: [] })),
      },
    })
    const key = bookKey('isbn:book:9780140328721', 'ebook')
    if (!key) throw new Error('No book key')
    itemCards.listDue.mockResolvedValueOnce([
      { itemId: 'book', key, mediaKey: 'isbn:book:9780140328721', refreshedAt: null },
    ])
    const result = await refreshItemCards(deps, window, 10)
    expect(result.due).toBe(1)
    expect(libraryCatalog.refreshCard.mock.calls.length + result.failed).toBe(1)
  })

  it('reads a series a member just followed in the background, and nothing for a film', async () => {
    const { deps, jobs, itemCards } = depsWith()
    refreshTitleSoon(deps, 'tmdb:movie:1')
    expect(jobs).toHaveLength(0)
    refreshTitleSoon(deps, 'tmdb:tv:7')
    await jobs[0]()
    expect(itemCards.listDue).toHaveBeenCalledWith(expect.objectContaining({ itemIds: ['item-tv-7'] }), 1)
    // A series the catalog does not know has nothing to read.
    refreshTitleSoon(deps, 'tmdb:tv:8')
    await jobs[1]()
    expect(itemCards.listDue).toHaveBeenCalledOnce()
  })

  it('leaves a new film whose releases could not be read for the refresher to read again', async () => {
    const { deps, jobs, libraryCatalog, mediaProvider } = depsWith()
    mediaProvider.schedule.mockRejectedValueOnce(new Error('down'))
    describeTitleSoon(deps, 'tmdb:movie:9')
    await jobs[0]()
    expect(libraryCatalog.describe).toHaveBeenCalledWith({
      collection: 'movies',
      items: [expect.objectContaining({ key: movieKey(9), fresh: false })],
    })
    const [[{ items }]] = libraryCatalog.describe.mock.calls as unknown as [[{ items: Array<{ card: object }> }]]
    expect(items[0].card).not.toHaveProperty('details.releases')
  })

  it('makes the item of a title a download was started for, and lets a busy source be', async () => {
    const { deps, jobs, libraryCatalog, mediaProvider } = depsWith()
    describeTitleSoon(deps, 'btih:abc')
    expect(jobs).toHaveLength(0)
    describeTitleSoon(deps, 'tmdb:movie:5')
    await jobs[0]()
    expect(libraryCatalog.describe).toHaveBeenCalledWith({
      collection: 'movies',
      items: [expect.objectContaining({ key: movieKey(5), fresh: true })],
    })
    mediaProvider.details.mockRejectedValueOnce(new MetadataBusyError(60))
    describeTitleSoon(deps, 'tmdb:movie:6')
    await jobs[1]()
    expect(await deps.siteSettings.get('metadata_busy_until')).toBeGreaterThan(Date.now())
    mediaProvider.details.mockRejectedValueOnce(new Error('down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    describeTitleSoon(deps, 'tmdb:movie:7')
    await jobs[2]()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('virtual works nothing needs', () => {
  it('removes those no keeper keeps', async () => {
    const { deps, itemCards } = depsWith()
    expect(await removeUnreferencedItems(deps, 10_000)).toBe(0)
    itemCards.listUnreferenced.mockResolvedValueOnce([
      { itemId: 'a', mediaKey: 'tmdb:movie:1', createdAt: 1 },
      { itemId: 'c', mediaKey: 'tmdb:tv:3', createdAt: 2 },
    ])
    expect(await removeUnreferencedItems(deps, 100_000_000)).toBe(1)
    expect(itemCards.listUnreferenced).toHaveBeenLastCalledWith(100_000_000 - 86_400_000, 50, null)
    expect(itemCards.remove).toHaveBeenCalledWith(['a'])
    expect(deps.itemKeepers.keptItems).toHaveBeenCalledWith(['a', 'c'])
  })

  it('reads past a full page of works the keepers keep, a few pages at most', async () => {
    const { deps, itemCards } = depsWith()
    const page = (from: number) =>
      Array.from({ length: 50 }, (_, index) => ({
        itemId: from === 0 && index === 0 ? 'c' : `kept-${from + index}`,
        mediaKey: `tmdb:movie:${from + index}`,
        createdAt: from + index,
      }))
    vi.mocked(deps.itemKeepers.keptItems).mockImplementation(
      async (ids) => new Set(ids.filter((id) => id.startsWith('kept-'))),
    )
    for (let from = 0; from < 10 * 50; from += 50) itemCards.listUnreferenced.mockResolvedValueOnce(page(from))
    expect(await removeUnreferencedItems(deps, 100_000_000)).toBe(1)
    // Each page starts after the last work of the one before, and the sweep stops after five.
    expect(itemCards.listUnreferenced).toHaveBeenCalledTimes(5)
    expect(itemCards.listUnreferenced.mock.calls[1]?.[2]).toMatchObject({ itemId: 'kept-49', createdAt: 49 })
    expect(itemCards.remove).toHaveBeenCalledWith(['c'])
  })
})

describe('items in memory', () => {
  it('has nothing due, airing or to sweep in a catalog that holds nothing', async () => {
    const empty = memoryItemCards()
    await expect(empty.listDue(window, 10)).resolves.toEqual([])
    await expect(empty.calendar({ movieItemIds: [], seriesItemIds: [], from: '', to: '' })).resolves.toEqual([])
    await expect(empty.listUnreferenced(0, 10)).resolves.toEqual([])
    await expect(empty.bookCards(['isbn:book:1'])).resolves.toEqual(new Map())
  })
})
