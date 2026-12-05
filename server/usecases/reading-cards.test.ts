import { describe, expect, it, vi } from 'vitest'
import { getBook } from './books'
import type { Deps } from './deps'
import { deleteLibraryState, listLibraryStates, saveLibraryState } from './library'
import { getNovel } from './novels'
import type { LibraryRecord, ReadingCardRecord } from './ports'
import { fillSavedReadingCard, listHeldReadingCards, refreshReadingCards } from './reading-cards'
import { MetadataBusyError } from './resource-errors'

vi.mock('./books', () => ({ getBook: vi.fn() }))
vi.mock('./novels', () => ({ getNovel: vi.fn() }))

function fixture() {
  const cards = new Map<string, ReadingCardRecord>()
  const rows = new Map<string, LibraryRecord>()
  const jobs: Array<() => Promise<void>> = []
  let cooldown = 0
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
    libraryRepo: {
      listAll: async () => [...rows.values()],
      delete: async (_member: string, key: string) => rows.delete(key),
      get: async (_member: string, key: string) => rows.get(key) ?? null,
      insert: async (row: LibraryRecord) => {
        rows.set(row.mediaKey, row)
      },
    },
    bookLibraryRepo: { listFiles: async () => [], listProgress: async () => [] },
    playStateRepo: { listTitleMarks: async () => [] },
    instanceSettingsRepo: {
      getMany: async () => ({ metadata_busy_until: String(cooldown) }),
      extendMetadataCooldown: async (until: number) => {
        cooldown = until
      },
    },
    defer: (job: () => Promise<void>) => jobs.push(job),
  } as unknown as Deps
  return { deps, cards, rows, jobs }
}

describe('saved reading cards', () => {
  it('keeps book and novel display fields on save and makes zero provider reads from subsequent list views', async () => {
    const { deps, jobs } = fixture()
    vi.mocked(getBook)
      .mockReset()
      .mockResolvedValue({ title: 'Book', authors: ['Author'], coverUrl: null, firstPublishYear: 1986 } as Awaited<
        ReturnType<typeof getBook>
      >)
    vi.mocked(getNovel)
      .mockReset()
      .mockResolvedValue({
        title: 'Novel',
        author: 'Writer',
        coverUrl: null,
        platform: 'qidian',
        status: 'finished',
      } as Awaited<ReturnType<typeof getNovel>>)

    await saveLibraryState(deps, 'member', { kind: 'book', mediaKey: 'openlibrary:work:OL1W' })
    await saveLibraryState(deps, 'member', { kind: 'novel', mediaKey: 'qidian:novel:1' })
    for (const job of jobs.splice(0)) await job()
    expect(getBook).toHaveBeenCalledTimes(1)
    expect(getNovel).toHaveBeenCalledTimes(1)
    vi.mocked(getBook).mockClear()
    vi.mocked(getNovel).mockClear()

    const list = () => listLibraryStates(deps, 'member')
    const first = await list()
    expect(first).toMatchObject([
      { readingCard: { kind: 'book', title: 'Book', authors: ['Author'], firstPublishYear: 1986 } },
      { readingCard: { kind: 'novel', title: 'Novel', author: 'Writer', platform: 'qidian' } },
    ])
    expect(await list()).toEqual(first)
    expect(jobs).toHaveLength(0)
    expect(getBook).not.toHaveBeenCalled()
    expect(getNovel).not.toHaveBeenCalled()
  })

  it('returns a saved card immediately, keeps a failed preview, and refills on re-save', async () => {
    const { deps, jobs } = fixture()
    const book = { kind: 'book', mediaKey: 'openlibrary:work:OL1W' } as const
    const novel = { kind: 'novel', mediaKey: 'qidian:novel:1' } as const
    const save = (input: typeof book | typeof novel) =>
      saveLibraryState(deps, 'member', input, undefined, { fillReadingCard: false })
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

    vi.mocked(getNovel).mockReset().mockRejectedValueOnce(new MetadataBusyError(60))
    expect(await fillSavedReadingCard(deps, await save(novel))).toMatchObject({ kind: 'novel', title: '1' })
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
      const mediaKey = `qidian:novel:${index}`
      rows.set(mediaKey, { mediaKey, kind: 'novel', savedAt: '2026-12-05T00:00:00Z' } as LibraryRecord)
    }
    vi.mocked(getNovel).mockReset().mockRejectedValueOnce(new MetadataBusyError(60))

    await listLibraryStates(deps, 'member')
    expect(getNovel).not.toHaveBeenCalled()
    await jobs.shift()?.()
    expect(getNovel).toHaveBeenCalledTimes(1)
    expect(cards.get('qidian:novel:1')).toMatchObject({ card: null, retryAt: expect.any(Number) })

    await listLibraryStates(deps, 'member')
    await jobs.shift()?.()
    expect(getNovel).toHaveBeenCalledTimes(1)
  })
})
