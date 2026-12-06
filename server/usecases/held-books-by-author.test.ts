import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { listOpenBookRequests } from './held-books-by-author'

describe('author page open book requests [spec: books/author-page]', () => {
  it('reads the open requests under every book key', async () => {
    const listOpenByKeyPrefix = vi.fn().mockResolvedValue([])
    const deps = { requestsRepo: { listOpenByKeyPrefix } } as unknown as Deps

    await expect(listOpenBookRequests(deps)).resolves.toEqual([])
    expect(listOpenByKeyPrefix).toHaveBeenCalledWith([
      'isbn:book:',
      'doubanbook:book:',
      'openlibrary:work:',
      'openlibrary:edition:',
    ])
  })
})
