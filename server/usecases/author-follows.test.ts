import type { BookSearchItem } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { followFormats, readAuthorWorks } from './author-follows'
import type { Deps } from './deps'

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

/** A faked Open Library (works newest first) and Douban. */
function fixture(options: { works?: BookSearchItem[]; douban?: DoubanBookHit[] | null } = {}) {
  const state = { works: options.works ?? [] }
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
  } as unknown as Deps
  return { deps, state, authorWorks, doubanAuthorWorks }
}

describe("a followed author's works [spec: books/author-follow]", () => {
  it('reads Open Library works newest first, a few pages for new works and more for every work', async () => {
    const works = Array.from({ length: 260 }, (_, index) => work(`OL${index}W`, `Work ${index}`, 2026 - index))
    const f = fixture({ works })
    expect(await readAuthorWorks(f.deps, 'OL31353A', 'new')).toHaveLength(100)
    expect(f.authorWorks).toHaveBeenCalledWith(null, 'OL31353A', 1, 50, 'newest')
    expect(f.authorWorks).toHaveBeenCalledTimes(2)
    f.authorWorks.mockClear()
    expect(await readAuthorWorks(f.deps, 'OL31353A', 'all')).toHaveLength(200)
    expect(f.authorWorks).toHaveBeenCalledTimes(4)
    // An author with fewer works stops at their last page.
    f.state.works = works.slice(0, 3)
    f.authorWorks.mockClear()
    expect((await readAuthorWorks(f.deps, 'OL31353A', 'all'))?.map((item) => item.title)).toEqual([
      'Work 0',
      'Work 1',
      'Work 2',
    ])
    expect(f.authorWorks).toHaveBeenCalledTimes(1)
  })

  it("reads a Douban author's books newest first, and nothing while Douban Book is off", async () => {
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
    const read = await readAuthorWorks(f.deps, 'douban-4561353', 'all')
    expect(f.doubanAuthorWorks).toHaveBeenCalledWith('https://douban.test', '4561353', 1, 'newest')
    expect(read?.map((item) => item.mediaKey)).toEqual(['doubanbook:book:300', 'doubanbook:book:100'])

    const off = fixture({ douban: null })
    expect(await readAuthorWorks(off.deps, 'douban-4561353', 'new')).toBeNull()
    expect(await readAuthorWorks(off.deps, 'not-an-author', 'new')).toBeNull()
  })

  it('gets ebooks, audiobooks or both', () => {
    expect(followFormats(null)).toEqual(['ebook'])
    expect(followFormats('audiobook')).toEqual(['audiobook'])
    expect(followFormats('both')).toEqual(['ebook', 'audiobook'])
  })
})
