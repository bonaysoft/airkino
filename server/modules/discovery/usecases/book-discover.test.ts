import { MetadataBusyError } from '@server/kernel/errors'
import { discoverBooks, readDoubanBookChart } from '@server/modules/metadata/usecases/books'
import { describe, expect, it, vi } from 'vitest'
import { getBookDiscover } from './book-discover'
import type { Deps } from './deps'

vi.mock('@server/modules/metadata/usecases/books', () => ({ discoverBooks: vi.fn(), readDoubanBookChart: vi.fn() }))
vi.mock('@server/modules/library', async (original) => ({
  ...(await original<typeof import('@server/modules/library')>()),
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
    const result = await getBookDiscover(deps, 'reader')
    expect(Object.keys(result.shelves)).toHaveLength(8)
    expect(result.shelves['douban-new']).toEqual([])
    expect(result.library).toEqual([])
    expect(discoverBooks).toHaveBeenCalledTimes(6)
    expect(readDoubanBookChart).toHaveBeenCalledTimes(2)
  })

  it('keeps AirMeta busy errors visible to the whole Discover request', async () => {
    const deps = shelves()
    vi.mocked(discoverBooks).mockRejectedValueOnce(new MetadataBusyError(30))
    await expect(getBookDiscover(deps, 'reader')).rejects.toMatchObject({ retryAfterSeconds: 30 })
  })
})
