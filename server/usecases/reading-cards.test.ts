import { MetadataBusyError } from '@server/kernel/errors'
import { bookOfExternalId, type CatalogKey } from '@server/modules/library'
import { createMemorySiteSettings } from '@server/modules/platform'
import { catalogItemId, memoryCatalog, memoryMemberState } from '@server/test-support/memory-music'
import { describe, expect, it, vi } from 'vitest'
import { getBook } from './books'
import type { Deps } from './deps'
import { deleteLibraryState, listLibraryStates, saveLibraryState } from './library'
import { bookKind } from './media-kinds'
import type { ReadingCardRecord } from './ports'
import { fillSavedReadingCard, listHeldReadingCards, refreshReadingCards } from './reading-cards'

vi.mock('./books', () => ({ getBook: vi.fn() }))

function fixture() {
  const cards = new Map<string, ReadingCardRecord>()
  // The catalog knows every book, so saving one reads no card of its own.
  const { catalog } = memoryCatalog()
  catalog.knows = async () => true
  const memberState = memoryMemberState([], (itemId) => {
    const key = JSON.parse(itemId) as { type: string; provider: string; externalId: string }
    const mediaKey = bookOfExternalId({ provider: key.provider, externalId: key.externalId })?.mediaKey
    if (key.type !== 'Book' || !mediaKey) return null
    return {
      itemId,
      type: 'Book',
      mediaKey,
      title: key.externalId,
      year: null,
      posterPath: null,
      tmdbId: null,
      creators: [],
      held: false,
      favoritedAt: null,
      playedAt: null,
      updatedAt: 0,
    }
  })
  const rows = {
    /** Saves a book as the member, as the library's state keeps it. */
    save(mediaKey: string, savedAt: string) {
      memberState.mark('member', catalogItemId(bookKind.itemKey(mediaKey) as CatalogKey), {
        favoritedAt: Date.parse(savedAt),
      })
    },
  }
  const jobs: Array<() => Promise<void>> = []
  const deps = {
    readingCardsRepo: {
      list: async (keys: string[]) => [...cards.values()].filter(({ mediaKey }) => keys.includes(mediaKey)),
      deleteUnsaved: async (key: string) => {
        cards.delete(key)
      },
      save: async (record: ReadingCardRecord) => {
        cards.set(record.mediaKey, record)
      },
    },
    libraryCatalog: catalog,
    memberStateRepo: memberState.repo,
    playStateRepo: memberState.playStates,
    bookLibraryRepo: { listFiles: async () => [] },
    siteSettings: createMemorySiteSettings(),
    defer: (job: () => Promise<void>) => jobs.push(job),
  } as unknown as Deps
  return { deps, cards, rows, jobs }
}

describe('saved reading cards', () => {
  it('keeps book display fields on save and makes zero provider reads from subsequent list views', async () => {
    const { deps, jobs } = fixture()
    vi.mocked(getBook)
      .mockReset()
      .mockResolvedValue({ title: 'Book', authors: ['Author'], coverUrl: null, firstPublishYear: 1986 } as Awaited<
        ReturnType<typeof getBook>
      >)

    await saveLibraryState(deps, 'member', { kind: 'book', mediaKey: 'openlibrary:work:OL1W' })
    for (const job of jobs.splice(0)) await job()
    expect(getBook).toHaveBeenCalledTimes(1)
    vi.mocked(getBook).mockClear()

    const list = () => listLibraryStates(deps, 'member')
    const first = await list()
    expect(first).toMatchObject([
      { readingCard: { kind: 'book', title: 'Book', authors: ['Author'], firstPublishYear: 1986 } },
    ])
    expect(await list()).toEqual(first)
    expect(jobs).toHaveLength(0)
    expect(getBook).not.toHaveBeenCalled()
  })

  it('returns a saved card immediately, keeps a failed preview, and refills on re-save', async () => {
    const { deps, jobs } = fixture()
    const book = { kind: 'book', mediaKey: 'openlibrary:work:OL1W' } as const
    const save = (input: typeof book) => saveLibraryState(deps, 'member', input, undefined, { fillReadingCard: false })
    const get = vi.mocked(getBook).mockReset().mockRejectedValueOnce(new Error('unavailable'))
    expect(await fillSavedReadingCard(deps, await save(book), { title: 'Preview', coverUrl: null })).toMatchObject({
      title: 'Preview',
    })
    expect(await deleteLibraryState(deps, 'member', book)).toBe(true)
    get.mockResolvedValueOnce({
      title: 'Refilled',
      authors: ['Author'],
      coverUrl: null,
      firstPublishYear: 1986,
    } as Awaited<ReturnType<typeof getBook>>)
    expect(await fillSavedReadingCard(deps, await save(book))).toMatchObject({ title: 'Refilled' })
    expect(get).toHaveBeenCalledTimes(2)

    get.mockRejectedValueOnce(new MetadataBusyError(60))
    expect(await deleteLibraryState(deps, 'member', book)).toBe(true)
    expect(await fillSavedReadingCard(deps, await save(book))).toMatchObject({ kind: 'book', title: 'OL1W' })
    expect(jobs).toHaveLength(0)
  })

  it('refreshes fresh held cards created before author IDs were recorded', async () => {
    const { deps, cards, jobs } = fixture()
    const mediaKey = 'openlibrary:work:OL1W'
    const card = { kind: 'book', title: 'Book', authors: ['Author'], coverUrl: null, firstPublishYear: 1986 } as const
    cards.set(mediaKey, { mediaKey, card: { ...card, authors: [...card.authors] }, retryAt: 0, updatedAt: Date.now() })
    vi.mocked(getBook)
      .mockReset()
      .mockResolvedValue({
        ...card,
        authors: [...card.authors],
        authorRefs: [{ name: 'Author', id: 'OL1A' }],
      } as unknown as Awaited<ReturnType<typeof getBook>>)
    await listHeldReadingCards(deps, [mediaKey])
    expect(jobs).toHaveLength(1)
    await jobs[0]()
    expect(cards.get(mediaKey)?.card).toMatchObject({ authorIds: ['OL1A'] })
    await listHeldReadingCards(deps, [mediaKey])
    expect(jobs).toHaveLength(1)
  })

  it('retains the last complete held card when AirMeta returns a degraded record', async () => {
    const { deps, cards } = fixture()
    const mediaKey = 'isbn:book:9780140328721'
    const card = {
      kind: 'book',
      title: 'Complete',
      coverUrl: null,
      authors: ['Author'],
      firstPublishYear: 1986,
    } as const
    const previous: ReadingCardRecord = {
      mediaKey,
      card: { ...card, authors: [...card.authors] },
      retryAt: 0,
      updatedAt: 1,
    }
    cards.set(mediaKey, previous)
    const read = vi
      .mocked(getBook)
      .mockReset()
      .mockResolvedValue({ title: 'Partial', degraded: true } as Awaited<ReturnType<typeof getBook>>)
    await refreshReadingCards(deps, [{ mediaKey, kind: 'book' }], true)
    expect(cards.get(mediaKey)).toEqual({ ...previous, retryAt: expect.any(Number) })
    expect(cards.get(mediaKey)?.retryAt).toBeGreaterThan(Date.now())
    await refreshReadingCards(deps, [{ mediaKey, kind: 'book' }], true)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('keeps failures and pauses legacy backfill while AirMeta is cooling down', async () => {
    const { deps, rows, cards, jobs } = fixture()
    for (let index = 1; index <= 7; index++) {
      const mediaKey = `openlibrary:work:OL${index}W`
      rows.save(mediaKey, '2026-12-05T00:00:00Z')
    }
    vi.mocked(getBook).mockReset().mockRejectedValueOnce(new MetadataBusyError(60))

    await listLibraryStates(deps, 'member')
    expect(getBook).not.toHaveBeenCalled()
    await jobs.shift()?.()
    expect(getBook).toHaveBeenCalledTimes(1)
    expect(cards.get('openlibrary:work:OL1W')).toMatchObject({ card: null, retryAt: expect.any(Number) })

    await listLibraryStates(deps, 'member')
    await jobs.shift()?.()
    expect(getBook).toHaveBeenCalledTimes(1)
  })
})
