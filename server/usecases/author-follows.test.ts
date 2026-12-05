import type { BookSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { AUTHOR_CHECK_MS, followFormats, fulfilFollowedAuthor } from './author-follows'
import type { Deps } from './deps'
import type { RequestRecord } from './ports'

vi.mock('./metadata-addon-state', () => ({
  addonSources: async (deps: { douban: boolean }) => (deps.douban ? { doubanbook: 'https://douban.test' } : null),
}))
type DoubanBookHit = {
  id: string
  title: string
  authors: string[]
  year: number
  coverUrl: null
  rating: null
  votes: null
}

const notify = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('./notifications', () => ({ notify }))

const DAY = 24 * 60 * 60 * 1000
/** The day of the follow: the faked clock starts here. */
const FOLLOWED = Date.parse('2026-12-04T08:00:00.000Z')

function work(id: string, title: string, year: number | null): BookSearchItem {
  return {
    mediaKey: `openlibrary:work:${id}`,
    title,
    authors: ['Ursula K. Le Guin'],
    languages: [],
    firstPublishYear: year,
    coverUrl: `https://covers.test/${id}.jpg`,
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
  }
}

function follow(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: 'follow-1',
    requestedByUserId: 'member-1',
    requesterName: 'Member',
    mediaKey: 'openlibrary:author:OL31353A',
    seasonNumber: null,
    bookFormat: null,
    status: 'approved',
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'Ursula K. Le Guin', year: null, imageUrl: null },
    follow: true,
    followScope: 'new',
    followFormat: 'ebook',
    followKnown: null,
    fulfilment: null,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    lastSearchedAt: null,
    nextSearchAt: FOLLOWED,
    nextAirDate: null,
    release: null,
    createdAt: FOLLOWED,
    updatedAt: FOLLOWED,
    ...overrides,
  }
}

/** A faked Open Library (works newest first), Douban, library and requests repository. */
function fixture(
  options: {
    works?: BookSearchItem[]
    douban?: DoubanBookHit[] | null
    asked?: Array<{ mediaKey: string; bookFormat: 'ebook' | 'audiobook' }>
    held?: Array<{ bookKey: string; format: 'ebook' | 'audiobook' }>
  } = {},
) {
  const state = { works: options.works ?? [] }
  let made = 0
  const requestsRepo = {
    setFollowKnown: vi.fn(async () => undefined),
    setFulfilment: vi.fn(async () => undefined),
    listForRequester: vi.fn(async () => options.asked ?? []),
    create: vi.fn(
      async (input: {
        id: string
        mediaKey: string
        bookFormat?: string | null
        display: RequestRecord['display']
      }) => {
        made += 1
        return { id: `made-${made}`, mediaKey: input.mediaKey, display: input.display }
      },
    ),
  }
  const authorWorks = vi.fn(
    async (_source: unknown, _id: string, page: number, pageSize: number, _sort: string | null) => ({
      results: state.works.slice((page - 1) * pageSize, page * pageSize),
      page,
      totalPages: Math.max(1, Math.ceil(state.works.length / pageSize)),
      totalResults: state.works.length,
    }),
  )
  const doubanAuthorWorks = vi.fn(async (_base: string, id: string, page: number, _sort: string | null) => ({
    id,
    personageId: null,
    name: '刘慈欣',
    total: options.douban?.length ?? 0,
    pageSize: 10,
    items: (options.douban ?? []).slice((page - 1) * 10, page * 10),
  }))
  const deps = {
    requestsRepo,
    douban: options.douban !== null,
    composedBooks: {
      async read(_kind: string, path: string, params: URLSearchParams) {
        const id = decodeURIComponent(path.split('/')[1])
        const page = Number(params.get('page'))
        const pageSize = Number(params.get('pageSize'))
        const sort = params.get('sort')
        if (id.startsWith('douban:')) {
          const result = await doubanAuthorWorks('https://douban.test', id.slice(7), page, sort)
          return {
            items: result.items.map((item) => ({
              work: null,
              title: item.title,
              doubanIds: [item.id],
              firstPublishYear: item.year,
              isbns13: [],
            })),
            pagination: { page, pageSize: 10, total: result.total, totalPages: Math.ceil(result.total / 10) },
          }
        }
        const result = await authorWorks(null, id, page, pageSize, sort)
        return {
          items: result.results.map((item) => ({
            work: item.mediaKey.split(':').at(-1),
            title: item.title,
            firstPublishYear: item.firstPublishYear,
            coverUrl: item.coverUrl,
            isbns13: [],
          })),
          pagination: { page, pageSize, total: result.totalResults, totalPages: result.totalPages },
        }
      },
    },
    bookLibraryRepo: {
      listFiles: vi.fn(async () =>
        (options.held ?? []).map((row) => ({ format: row.format, book: { bookKey: row.bookKey } })),
      ),
    },
  } as unknown as Deps
  return { deps, state, requestsRepo, authorWorks, doubanAuthorWorks }
}

describe('followed authors [spec: books/author-follow]', () => {
  it('with scope new, requests a work that appears after the follow, and announces it', async () => {
    notify.mockClear()
    const f = fixture({ works: [work('OL3W', 'Out the day of the follow', 2026), work('OL1W', 'Earthsea', 1968)] })

    // The first check, on the day of the follow, only records what is already out.
    expect(await fulfilFollowedAuthor(f.deps, follow(), FOLLOWED)).toEqual([])
    expect(f.authorWorks).toHaveBeenCalledWith(null, 'OL31353A', 1, 50, 'newest')
    expect(f.requestsRepo.setFollowKnown).toHaveBeenCalledWith('follow-1', ['openlibrary:work:OL3W'], FOLLOWED)
    expect(f.requestsRepo.create).not.toHaveBeenCalled()
    expect(f.requestsRepo.setFulfilment).toHaveBeenLastCalledWith(
      'follow-1',
      expect.objectContaining({ lastSearchedAt: FOLLOWED, nextSearchAt: FOLLOWED + AUTHOR_CHECK_MS }),
      FOLLOWED,
    )

    // A day later a new work is out.
    const later = FOLLOWED + DAY
    f.state.works = [work('OL4W', 'The New One', 2026), ...f.state.works]
    const made = await fulfilFollowedAuthor(f.deps, follow({ followKnown: ['openlibrary:work:OL3W'] }), later)

    expect(made).toEqual(['made-1'])
    expect(f.requestsRepo.create).toHaveBeenCalledTimes(1)
    expect(f.requestsRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        requestedByUserId: 'member-1',
        mediaKey: 'openlibrary:work:OL4W',
        bookFormat: null,
        status: 'approved',
        createdAt: later,
        display: { title: 'The New One', year: '2026', imageUrl: 'https://covers.test/OL4W.jpg' },
      }),
    )
    // It is searched by the next scheduled run, and the follow is checked again a day later.
    expect(f.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      'made-1',
      expect.objectContaining({ nextSearchAt: later }),
      later,
    )
    expect(f.requestsRepo.setFulfilment).toHaveBeenLastCalledWith(
      'follow-1',
      expect.objectContaining({ nextSearchAt: later + AUTHOR_CHECK_MS }),
      later,
    )
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith(
      expect.anything(),
      {
        event: 'new-book',
        requesterId: 'member-1',
        payload: { title: 'The New One', year: '2026', author: 'Ursula K. Le Guin', format: 'ebook' },
      },
      later,
    )
  })

  it('never counts an earlier work Open Library adds later as new', async () => {
    const f = fixture({ works: [work('OL9W', 'Catalogued late', 1971)] })
    expect(await fulfilFollowedAuthor(f.deps, follow({ followKnown: [] }), FOLLOWED + DAY)).toEqual([])
    expect(f.requestsRepo.create).not.toHaveBeenCalled()
  })

  it('with scope all, also requests earlier works in every format chosen, but not one asked for or held', async () => {
    notify.mockClear()
    const f = fixture({
      works: [work('OL3W', 'Recent', 2026), work('OL2W', 'Middle', 1990), work('OL1W', 'Earthsea', 1968)],
      asked: [{ mediaKey: 'openlibrary:work:OL2W', bookFormat: 'ebook' }],
      held: [{ bookKey: 'openlibrary:work:OL1W', format: 'audiobook' }],
    })
    const made = await fulfilFollowedAuthor(f.deps, follow({ followScope: 'all', followFormat: 'both' }), FOLLOWED)

    expect(f.authorWorks).toHaveBeenCalledTimes(1)
    const asked = f.requestsRepo.create.mock.calls.map(([input]) => [input.mediaKey, input.bookFormat])
    expect(asked).toEqual([
      ['openlibrary:work:OL3W', null],
      ['openlibrary:work:OL3W', 'audiobook'],
      ['openlibrary:work:OL2W', 'audiobook'],
      ['openlibrary:work:OL1W', null],
    ])
    expect(made).toHaveLength(4)
    expect(f.requestsRepo.listForRequester).toHaveBeenCalledWith('member-1', expect.any(Array), {
      includeWithdrawn: true,
    })
    // Earlier works are not news: nothing is announced on the first check.
    expect(notify).not.toHaveBeenCalled()
  })

  it("reads a Douban author's books newest first, and waits while Douban Book is off", async () => {
    const hit = (id: string, year: number): DoubanBookHit => ({
      id,
      title: `Book ${id}`,
      authors: ['刘慈欣'],
      year,
      coverUrl: null,
      rating: null,
      votes: null,
    })
    const f = fixture({ douban: [hit('300', 2026), hit('100', 2008)] })
    const douban = follow({ mediaKey: 'doubanbook:author:4561353', followScope: 'all' })
    await fulfilFollowedAuthor(f.deps, douban, FOLLOWED)
    expect(f.doubanAuthorWorks).toHaveBeenCalledWith('https://douban.test', '4561353', 1, 'newest')
    expect(f.requestsRepo.create.mock.calls.map(([input]) => input.mediaKey)).toEqual([
      'doubanbook:book:300',
      'doubanbook:book:100',
    ])

    const off = fixture({ douban: null })
    expect(await fulfilFollowedAuthor(off.deps, douban, FOLLOWED)).toEqual([])
    // Nothing read means nothing recorded: the first check waits until Douban Book is back.
    expect(off.requestsRepo.setFollowKnown).not.toHaveBeenCalled()
    expect(off.requestsRepo.setFulfilment).toHaveBeenCalledWith(
      'follow-1',
      expect.objectContaining({ nextSearchAt: FOLLOWED + AUTHOR_CHECK_MS }),
      FOLLOWED,
    )
  })

  it('ignores a request that is not an author follow', async () => {
    const f = fixture()
    expect(await fulfilFollowedAuthor(f.deps, follow({ mediaKey: 'openlibrary:work:OL1W' }), FOLLOWED)).toEqual([])
    expect(f.requestsRepo.setFulfilment).not.toHaveBeenCalled()
  })

  it('gets ebooks, audiobooks or both', () => {
    expect(followFormats({ followFormat: null })).toEqual(['ebook'])
    expect(followFormats({ followFormat: 'audiobook' })).toEqual(['audiobook'])
    expect(followFormats({ followFormat: 'both' })).toEqual(['ebook', 'audiobook'])
  })
})
