import type { MetadataRead } from '@server/usecases/ports'
import { describe, expect, it, vi } from 'vitest'
import { createAirMetaBookIds } from './airmeta-book-ids'

describe("AirMeta's book ids", () => {
  const answer = (status: number, body: unknown) => vi.fn(async (_reads: MetadataRead[]) => [{ status, body }])

  it('reads /v1/ids for an ISBN or a Douban book through the batch endpoint [spec: books/clean-address]', async () => {
    const batch = answer(200, {
      source: 'douban',
      type: 'work',
      id: '2567698',
      openlibrary: { work: 'OL17267881W', author: 'OL7044246A' },
      isbn13: ['9787536692930'],
      via: 'isbn',
      title: '三体',
      author: '刘慈欣',
    })
    const match = await createAirMetaBookIds({ batch }).match({ source: 'douban', id: '2567698' })
    expect(batch).toHaveBeenCalledWith([{ provider: 'ids', path: 'douban/work/2567698' }])
    expect(match).toEqual({
      openLibraryWork: 'OL17267881W',
      isbn13: ['9787536692930'],
      title: '三体',
      author: '刘慈欣',
    })
  })

  it('answers a book Open Library lacks unmatched, an unknown id null and a failed read undefined', async () => {
    const lacking = answer(200, { openlibrary: null, isbn13: ['9787309188189', 7], title: null, author: null })
    expect(await createAirMetaBookIds({ batch: lacking }).match({ source: 'isbn', id: '9787309188189' })).toEqual({
      openLibraryWork: null,
      isbn13: ['9787309188189'],
      title: null,
      author: null,
    })
    const odd = answer(200, { openlibrary: { work: 'OL1M' } })
    expect((await createAirMetaBookIds({ batch: odd }).match({ source: 'isbn', id: '1' }))?.openLibraryWork).toBeNull()
    expect(await createAirMetaBookIds({ batch: answer(404, null) }).match({ source: 'isbn', id: '1' })).toBeNull()
    expect(await createAirMetaBookIds({ batch: answer(400, null) }).match({ source: 'isbn', id: '1' })).toBeNull()
    expect(await createAirMetaBookIds({ batch: answer(502, null) }).match({ source: 'isbn', id: '1' })).toBeUndefined()
    expect(await createAirMetaBookIds({ batch: answer(200, null) }).match({ source: 'isbn', id: '1' })).toBeUndefined()
    const none = vi.fn(async () => [])
    expect(await createAirMetaBookIds({ batch: none }).match({ source: 'isbn', id: '1' })).toBeUndefined()
  })

  it('reads which Open Library author a Douban author is [spec: books/author-page]', async () => {
    const batch = answer(200, {
      source: 'douban',
      type: 'author',
      id: '4561353',
      openlibrary: { work: null, author: 'OL7044246A' },
      via: 'wikidata',
    })
    const ids = createAirMetaBookIds({ batch })
    expect(await ids.matchAuthor({ source: 'douban', id: '4561353' })).toBe('OL7044246A')
    expect(batch).toHaveBeenCalledWith([{ provider: 'ids', path: 'douban/author/4561353' }])
    expect(
      await createAirMetaBookIds({ batch: answer(200, { openlibrary: null }) }).matchAuthor({
        source: 'douban',
        id: '1',
      }),
    ).toBeNull()
    expect(
      await createAirMetaBookIds({ batch: answer(404, null) }).matchAuthor({ source: 'douban', id: '1' }),
    ).toBeNull()
    expect(
      await createAirMetaBookIds({ batch: answer(502, null) }).matchAuthor({ source: 'douban', id: '1' }),
    ).toBeUndefined()
  })
})
