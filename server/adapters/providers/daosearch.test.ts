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

const proxy = { baseUrl: 'https://airmeta.test/v1/daosearch', apiKey: null }
const direct = { baseUrl: 'https://daosearch.io/api/v1', apiKey: 'private-project-key' }

describe('DaoSearch catalogue', () => {
  it.each([proxy, direct])('uses the same API for $baseUrl', async (target) => {
    const upstream = {
      source: book.platform,
      source_book_id: book.id,
      title: book.title,
      author: book.author,
      url: book.attributionUrl,
      chapter_count: book.chapterCount,
      status: 'completed',
    }
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) => {
      if (String(url).includes('/rankings/')) return Response.json({ data: { entries: [{ book: upstream }] } })
      if (String(url).endsWith('/genres')) return Response.json({ data: [{ zh: '玄幻', en: 'Fantasy' }] })
      if (String(url).includes('/books?')) return Response.json({ data: [upstream], page: { number: 2, last: 5 } })
      if (String(url).includes('/search?')) return Response.json({ data: [upstream] })
      return Response.json({ data: upstream })
    })
    const provider = createNovelCatalogue(fetch)
    const card = { mediaKey: 'qidian:novel:1010868264', title: 'Lord of Mysteries', author: '爱潜水的乌贼' }
    const input = { platform: 'qidian', page: 2, genre: '玄幻', status: 'finished' } as const
    await expect(provider.browse(input, target, 'en-US')).resolves.toMatchObject({
      items: [card],
      page: 2,
      totalPages: 5,
    })
    const [address] = fetch.mock.calls[0]
    expect(new URL(String(address)).searchParams.get('status')).toBe('completed')
    expect(new URL(String(address)).searchParams.get('genre')).toBe('玄幻')
    expect(fetch).toHaveBeenCalledWith(
      address,
      expect.objectContaining({
        headers: expect.anything(),
        redirect: 'manual',
        cache: 'no-store',
      }),
    )
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe(
      target.apiKey ? `Bearer ${target.apiKey}` : null,
    )
    await expect(provider.genres('qidian', target)).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(provider.chart('qidian', 'yuepiao', target, 'en-US')).resolves.toMatchObject([card])
    expect(fetch).toHaveBeenLastCalledWith(`${target.baseUrl}/qidian/rankings/yuepiao`, expect.anything())
    await expect(provider.search('诡秘之主', target)).resolves.toMatchObject([{ title: '诡秘之主' }])
    await expect(provider.novel('qidian', book.id, target, 'en-US')).resolves.toMatchObject({
      ...card,
      attributionUrl: book.attributionUrl,
      chapterCount: 1419,
    })
  })

  it('maps only mirror throttling to a busy error and rejects malformed responses', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'Retry-After': '15' } }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ data: {} }))
    const provider = createNovelCatalogue(fetch)
    await expect(provider.genres('qidian', proxy)).rejects.toMatchObject({ status: 502 })
    await expect(provider.genres('qidian', proxy)).rejects.toMatchObject({ retryAfterSeconds: 15 })
    await expect(provider.genres('qidian', direct)).rejects.toMatchObject({ status: 429 })
    await expect(provider.genres('qidian', proxy)).rejects.toMatchObject({ status: 502 })
  })

  it.each([
    ['25', 25],
    ['Tue, 01 Dec 2026 00:00:45 GMT', 45],
    ['invalid', undefined],
  ])('preserves a direct Retry-After of %s without signaling AirMeta', async (header, seconds) => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T00:00:00Z'))
    const outgoing = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({}, { status: 429, headers: { 'Retry-After': header } }))
    const onBusy = vi.fn()
    try {
      await expect(createNovelCatalogue(outgoing).search('test', direct, undefined, { onBusy })).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: seconds,
      })
      expect(onBusy).not.toHaveBeenCalled()
    } finally {
      now.mockRestore()
    }
  })

  it.each([proxy, direct])('follows book redirects within $baseUrl', async (target) => {
    const canonical = `${target.baseUrl}/books/qidian/1010868264`
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { Location: new URL(canonical).pathname } }))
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
    const provider = createNovelCatalogue(fetch)
    await expect(provider.novel('qidian', '42', target, 'en-US')).resolves.toMatchObject({
      id: book.id,
      title: 'Lord of Mysteries',
      author: 'The Squid Who Loves Diving',
    })
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      canonical,
      expect.objectContaining({
        redirect: 'manual',
      }),
    )
    await expect(provider.novel('qidian', '42', target)).rejects.toMatchObject({ status: 301 })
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
    const provider = createNovelCatalogue(fetch)
    await expect(provider.chart('qidian', 'yuepiao', direct)).resolves.toMatchObject([{ id: book.id }, { id: '3' }])
  })
})
