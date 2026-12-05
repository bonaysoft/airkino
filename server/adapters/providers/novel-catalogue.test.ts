import { describe, expect, it, vi } from 'vitest'
import { createNovelCatalogue } from './novel-catalogue'

const baseUrl = 'https://airmeta.test/v1/novels'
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
  latestChapter: { id: '2', title: '第二章', at: '2026-12-01T00:00:00Z' },
  url: 'https://www.qidian.com/book/1010868264/',
  attributionUrl: 'https://catalogue.example.test/books/1010868264',
}

describe('the AirMeta novel catalogue', () => {
  it('reads all catalogue resources from the unified endpoint and localizes display fields', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/genres')) return Response.json({ items: [{ zh: '玄幻', en: 'Fantasy' }] })
      if (url.pathname === '/v1/novels') return Response.json({ items: [book], page: 2, totalPages: 5 })
      if (url.pathname.endsWith('/search') || url.pathname.includes('/charts/')) return Response.json({ items: [book] })
      return Response.json(book)
    })
    const provider = createNovelCatalogue(fetch)
    const card = {
      mediaKey: 'qidian:novel:1010868264',
      title: 'Lord of Mysteries',
      author: '爱潜水的乌贼',
      synopsis: 'A web novel',
      tags: ['Fantasy'],
      url: book.url,
      attributionUrl: book.attributionUrl,
    }
    const input = { platform: 'qidian', page: 2, genre: '玄幻', status: 'finished' } as const
    await expect(provider.browse(input, baseUrl, 'en-US')).resolves.toMatchObject({
      items: [card],
      page: 2,
      totalPages: 5,
    })
    await expect(provider.genres('qidian', baseUrl)).resolves.toEqual([{ zh: '玄幻', en: 'Fantasy' }])
    await expect(provider.chart('qidian', 'yuepiao', baseUrl, 'en-US')).resolves.toMatchObject([card])
    await expect(provider.search('诡秘之主', baseUrl)).resolves.toMatchObject([{ title: '诡秘之主' }])
    await expect(provider.novel('qidian', book.id, baseUrl, 'en-US')).resolves.toMatchObject({
      ...card,
      chapterCount: 1419,
      latestChapter: {
        id: '2',
        title: '第二章',
        publishedAt: '2026-12-01T00:00:00Z',
        url: 'https://www.qidian.com/chapter/1010868264/2/',
      },
    })
    const query = new URLSearchParams({ platform: 'qidian', genre: '玄幻', status: 'finished', page: '2' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}?${query}`,
      `${baseUrl}/qidian/genres`,
      `${baseUrl}/qidian/charts/yuepiao`,
      `${baseUrl}/search?${new URLSearchParams({ q: '诡秘之主' })}`,
      `${baseUrl}/qidian/1010868264`,
    ])
    for (const [, options] of fetch.mock.calls) {
      expect(new Headers(options?.headers).get('Authorization')).toBeNull()
      expect(options?.redirect).toBe('manual')
    }
  })

  it('maps throttling and reports missing, malformed and unreachable responses', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'Retry-After': '15' } }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ items: {} }))
    const provider = createNovelCatalogue(fetch)
    const onBusy = vi.fn()
    await expect(provider.genres('qidian', baseUrl)).rejects.toMatchObject({ status: 502 })
    await expect(provider.search('test', baseUrl, undefined, { onBusy })).rejects.toMatchObject({
      retryAfterSeconds: 15,
    })
    expect(onBusy).toHaveBeenCalledExactlyOnceWith(15)
    await expect(provider.novel('qidian', book.id, baseUrl)).rejects.toMatchObject({ status: 404 })
    await expect(provider.genres('qidian', baseUrl)).rejects.toMatchObject({ status: 502 })
  })

  it('refuses to attach a different novel to the requested identity', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json(book))
    await expect(createNovelCatalogue(fetch).novel('qidian', '42', baseUrl)).rejects.toMatchObject({ status: 502 })
  })

  it('keeps the chart order and can return an unattributed original', async () => {
    const items = [book, { ...book, id: '42', attributionUrl: null, title: { zh: '另一部', en: null } }]
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ items }))
    const chart = await createNovelCatalogue(fetch).chart('qidian', 'yuepiao', baseUrl, 'en-US')
    expect(chart).toMatchObject([{ id: book.id }, { id: '42', title: '另一部' }])
    expect(chart[1]).not.toHaveProperty('attributionUrl')
  })
})
