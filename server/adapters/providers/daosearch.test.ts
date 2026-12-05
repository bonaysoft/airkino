import { describe, expect, it, vi } from 'vitest'
import { createNovelCatalogue } from './daosearch'

const book = {
  id: '1010868264',
  platform: 'qidian',
  title: { zh: '诡秘之主', en: 'Lord of Mysteries' },
  author: { zh: '爱潜水的乌贼', en: null },
  synopsis: { zh: '一部网文', en: 'A web novel' },
  coverUrl: null,
  tags: [{ zh: '玄幻', en: 'Fantasy' }],
  status: 'finished',
  words: 4467719,
  chapterCount: 1419,
  updatedAt: null,
  attributionUrl: 'https://daosearch.io/qidian/book/1010868264/lord-of-mysteries',
}

describe('AirMeta DaoSearch catalogue', () => {
  it('detects proxy availability and reads bilingual genres', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/availability')) return Response.json({ managed: true })
      expect(url).toBe('https://airmeta.internal/genres?platform=qidian')
      return Response.json({ items: [{ zh: '玄幻', en: 'Fantasy' }] })
    })
    const provider = createNovelCatalogue({ fetch })
    await expect(provider.proxyAvailable()).resolves.toBe(true)
    await expect(provider.genres('qidian', null)).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    expect(fetch).toHaveBeenLastCalledWith('https://airmeta.internal/genres?platform=qidian', { signal: undefined })
  })

  it('keeps the custom key away from AirMeta and localizes both response shapes', async () => {
    const upstream = {
      source: book.platform,
      source_book_id: book.id,
      title: book.title,
      author: book.author,
      url: book.attributionUrl,
      chapter_count: book.chapterCount,
      status: 'completed',
    }
    const proxy = vi.fn(async (url: string) => {
      if (url.includes('/charts/')) return Response.json({ items: [book] })
      if (url.includes('/novels?')) return Response.json({ items: [book], page: 2, totalPages: 5 })
      if (url.includes('/search?')) return Response.json({ items: [book] })
      return Response.json(book)
    })
    const direct = vi.fn<typeof fetch>(async (url) => {
      if (String(url).includes('/rankings/')) return Response.json({ data: { entries: [{ book: upstream }] } })
      if (String(url).endsWith('/genres')) return Response.json({ data: [{ zh: '玄幻', en: 'Fantasy' }] })
      if (String(url).includes('/books?')) return Response.json({ data: [upstream], page: { number: 2, last: 5 } })
      if (String(url).includes('/search?')) return Response.json({ data: [upstream] })
      return Response.json({ data: upstream })
    })
    const provider = createNovelCatalogue({ fetch: proxy }, direct)
    const card = { mediaKey: 'qidian:novel:1010868264', title: 'Lord of Mysteries', author: '爱潜水的乌贼' }
    const input = { platform: 'qidian', page: 2, genre: '玄幻', status: 'finished' } as const
    await expect(provider.browse(input, 'private-project-key', 'en-US')).resolves.toMatchObject({
      items: [card],
      page: 2,
      totalPages: 5,
    })
    const [address] = direct.mock.calls[0]
    expect(new URL(String(address)).searchParams.get('status')).toBe('completed')
    expect(new URL(String(address)).searchParams.get('genre')).toBe('玄幻')
    expect(direct).toHaveBeenCalledWith(
      address,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer private-project-key' }),
        redirect: 'manual',
        cache: 'no-store',
      }),
    )
    await expect(provider.genres('qidian', 'private-project-key')).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(provider.chart('qidian', 'yuepiao', 'private-project-key', 'en-US')).resolves.toMatchObject([card])
    expect(direct).toHaveBeenLastCalledWith('https://daosearch.io/api/v1/qidian/rankings/yuepiao', expect.anything())
    await expect(provider.search('诡秘之主', 'private-project-key')).resolves.toMatchObject([{ title: '诡秘之主' }])
    await expect(provider.novel('qidian', book.id, 'private-project-key', 'en-US')).resolves.toMatchObject({
      ...card,
      attributionUrl: book.attributionUrl,
      chapterCount: 1419,
    })
    expect(proxy).not.toHaveBeenCalled()
    await expect(provider.chart('qidian', 'yuepiao', null, 'en-US')).resolves.toMatchObject([card])
    expect(proxy).toHaveBeenLastCalledWith('https://airmeta.internal/charts/qidian/yuepiao', { signal: undefined })
    await expect(provider.browse(input, null, 'en-US')).resolves.toMatchObject({ items: [card] })
    const { signal } = new AbortController()
    await expect(provider.search('诡秘之主', null, 'zh-CN', { signal })).resolves.toMatchObject([
      { ...card, title: '诡秘之主' },
    ])
    expect(proxy).toHaveBeenLastCalledWith(expect.stringContaining('/search?'), { signal })
    await expect(provider.novel('qidian', book.id, null, 'en-US')).resolves.toMatchObject(card)
  })

  it('rejects invalid response data and preserves upstream error status', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('private binding unavailable'))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...book, attributionUrl: 'https://elsewhere.test/book' }] }))
    const provider = createNovelCatalogue({ fetch })
    await expect(provider.proxyAvailable()).resolves.toBe(false)
    const onBusy = vi.fn()
    await expect(provider.search('test', null, undefined, { onBusy })).rejects.toMatchObject({ status: 429 })
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(60)
    await expect(provider.search('test', null)).rejects.toMatchObject({ status: 502 })
  })

  it('opens a reassigned book ID and rejects a redirect off DaoSearch', async () => {
    const canonical = 'https://daosearch.io/api/v1/books/qidian/1010868264'
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { Location: canonical } }))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            source: 'qidian',
            source_book_id: book.id,
            url: book.attributionUrl,
            title: book.title,
            author: { en: 'The Squid Who Loves Diving', zh: null },
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { Location: 'https://elsewhere.test/api/v1/books/qidian/1010868264' },
        }),
      )
    const provider = createNovelCatalogue(undefined, fetch)
    await expect(provider.novel('qidian', '42', 'private-project-key', 'en-US')).resolves.toMatchObject({
      id: book.id,
      title: 'Lord of Mysteries',
      author: 'The Squid Who Loves Diving',
    })
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      canonical,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer private-project-key' }),
      }),
    )
    await expect(provider.novel('qidian', '42', 'private-project-key')).rejects.toMatchObject({ status: 301 })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('keeps ranked books in order when a book has no title', async () => {
    const ranked = {
      source: 'qidian',
      source_book_id: book.id,
      url: book.attributionUrl,
      title: book.title,
      author: book.author,
    }
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({
        data: {
          entries: [
            { book: ranked },
            { book: { ...ranked, source_book_id: '2', title: null } },
            { book: { ...ranked, source_book_id: '3', title: { zh: '第三本', en: null } } },
          ],
        },
      }),
    )
    const provider = createNovelCatalogue(undefined, fetch)
    await expect(provider.chart('qidian', 'yuepiao', 'private-project-key')).resolves.toMatchObject([
      { id: book.id },
      { id: '3' },
    ])
  })
})
