import { bookWork } from '@server/test-support/composed-books'
import { expect, it, vi } from 'vitest'
import { bookListResults, getBook } from './books'

it('reads a saved book edition key through the edition gateway', async () => {
  const key = 'openlibrary:edition:OL1M'
  const edition = { mediaKey: key, title: 'Edition' }
  const details = vi.fn(async () => edition)
  const deps = { bookProvider: { details } } as unknown as Parameters<typeof getBook>[0]
  await expect(getBook(deps, key)).resolves.toEqual(edition)
  expect(details).toHaveBeenCalledExactlyOnceWith(key)
})

it.each([
  { title: ' Dune ', localizedTitle: ' 沙丘 ', expected: { title: '沙丘', aliases: ['Dune'] } },
  { title: 'Dune', localizedTitle: ' Dune ', expected: { title: 'Dune', aliases: [] } },
  { title: 'Dune', localizedTitle: ' ', expected: { title: 'Dune', aliases: [] } },
  { title: ' ', localizedTitle: '沙丘', expected: { title: '沙丘', aliases: [] } },
])('keeps distinct nonblank book spellings ($title, $localizedTitle)', ({ title, localizedTitle, expected }) => {
  expect(bookListResults([bookWork({ title, localizedTitle })])).toMatchObject([expected])
})
