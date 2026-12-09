import { expect, it, vi } from 'vitest'
import { getBook } from './books'

it('reads a saved book edition key through the edition gateway', async () => {
  const key = 'openlibrary:edition:OL1M'
  const edition = { mediaKey: key, title: 'Edition' }
  const details = vi.fn(async () => edition)
  const deps = { bookProvider: { details } } as unknown as Parameters<typeof getBook>[0]
  await expect(getBook(deps, key)).resolves.toEqual(edition)
  expect(details).toHaveBeenCalledExactlyOnceWith(key)
})
