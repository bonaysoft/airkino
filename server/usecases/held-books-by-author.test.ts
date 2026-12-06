import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { listOpenBookRequests } from './held-books-by-author'

describe('author page open book requests [spec: books/author-page]', () => {
  it('reads the open requests for books, asked for whole or as audiobooks', async () => {
    const listOpenOfTypes = vi.fn().mockResolvedValue([])
    const deps = { requestsRepo: { listOpenOfTypes } } as unknown as Deps

    await expect(listOpenBookRequests(deps)).resolves.toEqual([])
    expect(listOpenOfTypes).toHaveBeenCalledWith(['Book', 'AudioBook'])
  })
})
