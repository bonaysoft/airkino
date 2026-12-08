import { MetadataBusyError } from '@server/kernel/errors'
import { describe, expect, it, vi } from 'vitest'
import { getBookDiscover } from './book-discover'
import { discoverBooks, readDoubanBookChart } from './book-pages'
import type { Deps } from './deps'

vi.mock('./book-pages', () => ({ discoverBooks: vi.fn(), readDoubanBookChart: vi.fn() }))
vi.mock('@server/modules/shelf', async (original) => ({
  ...(await original<typeof import('@server/modules/shelf')>()),
  listLibraryBooks: async () => [],
}))

function shelves() {
  const page = { results: [], page: 1, pageSize: 24, totalResults: 0, totalPages: 0 }
  vi.mocked(discoverBooks).mockReset().mockResolvedValue(page)
  vi.mocked(readDoubanBookChart).mockReset().mockResolvedValue(page)
  return {} as Deps
}

describe('book Discover shelves', () => {
  it('reads the fixed shelves and isolates individual provider failures', async () => {
    const deps = shelves()
    vi.mocked(readDoubanBookChart).mockRejectedValueOnce(new Error('unavailable'))
    const result = await getBookDiscover(deps, 'reader', 'zh-CN')
    expect(Object.keys(result.shelves)).toHaveLength(8)
    expect(result.shelves['douban-new']).toEqual([])
    expect(result.library).toEqual([])
    expect(discoverBooks).toHaveBeenCalledTimes(6)
    expect(readDoubanBookChart).toHaveBeenCalledTimes(2)
  })

  it('leaves the Douban shelves out unless the reader reads Chinese [spec: books/douban-charts]', async () => {
    const deps = shelves()
    const result = await getBookDiscover(deps, 'reader', 'en-US')
    expect(Object.keys(result.shelves)).toHaveLength(6)
    expect(result.shelves).not.toHaveProperty('douban-new')
    expect(result.shelves).not.toHaveProperty('douban-top250')
    expect(readDoubanBookChart).not.toHaveBeenCalled()
    expect((await getBookDiscover(shelves(), 'reader')).shelves).not.toHaveProperty('douban-top250')
  })

  it('keeps AirMeta busy errors visible to the whole Discover request', async () => {
    const deps = shelves()
    vi.mocked(discoverBooks).mockRejectedValueOnce(new MetadataBusyError(30))
    await expect(getBookDiscover(deps, 'reader')).rejects.toMatchObject({ retryAfterSeconds: 30 })
  })
})
