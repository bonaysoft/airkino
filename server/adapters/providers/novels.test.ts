import { NovelProviderError } from '@server/usecases/ports'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { airMetaNovels } from './novels'

afterEach(() => vi.unstubAllGlobals())

const QIDIAN = 'https://airmeta.airkino.test/v1/qidian'
const JJWXC = 'https://airmeta.airkino.test/v1/jjwxc'

function stubFetch(handler: (url: string) => Response) {
  const fetch = vi.fn(async (input: string | URL) => handler(input.toString()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('AirMeta novels', () => {
  it('reads a novel in AirMeta’s one shape and links it and its latest chapter to its platform', async () => {
    stubFetch((url) => {
      expect(url).toBe(`${QIDIAN}/novels/1010868264`)
      return Response.json({
        platform: 'qidian',
        id: '1010868264',
        title: '诡秘之主',
        author: { id: '4362088', name: '爱潜水的乌贼' },
        cover: 'https://bookcover.yuewen.com/qdbimg/349573/1010868264/300',
        synopsis: '蒸汽与机械的浪潮中',
        tags: ['玄幻', '异世大陆', 3],
        status: 'finished',
        words: 4467719,
        chapterCount: 1418,
        updatedAt: '2022-11-25T08:27:26.000Z',
        latestChapter: { id: '736925757', title: '新番外发布', at: '2022-11-25T08:27:26.000Z' },
      })
    })
    await expect(airMetaNovels.novel(QIDIAN, 'qidian', '1010868264')).resolves.toEqual({
      mediaKey: 'qidian:novel:1010868264',
      platform: 'qidian',
      id: '1010868264',
      title: '诡秘之主',
      author: '爱潜水的乌贼',
      coverUrl: 'https://bookcover.yuewen.com/qdbimg/349573/1010868264/300',
      synopsis: '蒸汽与机械的浪潮中',
      tags: ['玄幻', '异世大陆'],
      status: 'finished',
      words: 4467719,
      url: 'https://www.qidian.com/book/1010868264/',
      chapterCount: 1418,
      updatedAt: '2022-11-25T08:27:26.000Z',
      latestChapter: {
        id: '736925757',
        title: '新番外发布',
        publishedAt: '2022-11-25T08:27:26.000Z',
        url: 'https://www.qidian.com/chapter/1010868264/736925757/',
      },
    })
  })

  it('takes a novel whose platform does not say as still being written, with no latest chapter', async () => {
    stubFetch(() => Response.json({ id: '4472787', title: '高攀', author: { name: '蛋挞鲨' }, cover: '' }))
    await expect(airMetaNovels.novel(JJWXC, 'jjwxc', '4472787')).resolves.toMatchObject({
      status: 'serializing',
      coverUrl: null,
      tags: [],
      words: null,
      chapterCount: null,
      updatedAt: null,
      latestChapter: null,
    })
  })

  it('lists the chapters in order with their volume, and leaves out one without an id or title', async () => {
    stubFetch((url) => {
      expect(url).toBe(`${JJWXC}/novels/4472787/chapters`)
      return Response.json({
        platform: 'jjwxc',
        novelId: '4472787',
        status: null,
        chapters: [
          { id: '1', volume: null, title: '试镜', words: 4752, at: '2022-11-29T20:57:15+08:00', vip: false },
          { id: '2', volume: '', title: '' },
          { id: '141', volume: '流水账综艺（慎买）', title: '综艺·完', words: 3963, at: null, vip: true },
        ],
      })
    })
    await expect(airMetaNovels.chapters(JJWXC, 'jjwxc', '4472787')).resolves.toEqual([
      {
        id: '1',
        volume: null,
        title: '试镜',
        words: 4752,
        publishedAt: '2022-11-29T20:57:15+08:00',
        vip: false,
        url: 'https://www.jjwxc.net/onebook.php?novelid=4472787&chapterid=1',
      },
      {
        id: '141',
        volume: '流水账综艺（慎买）',
        title: '综艺·完',
        words: 3963,
        publishedAt: null,
        vip: true,
        url: 'https://my.jjwxc.net/onebook_vip.php?novelid=4472787&chapterid=141',
      },
    ])
  })

  it('searches by the query and keeps the matches it can address', async () => {
    stubFetch((url) => {
      expect(url).toBe(`${QIDIAN}/search?q=%E8%AF%A1%E7%A7%98`)
      return Response.json({
        items: [
          { id: '1010868264', title: '诡秘之主', author: { name: '爱潜水的乌贼' }, status: 'finished' },
          { id: 'abc', title: '坏的' },
          { id: '1', title: '' },
        ],
      })
    })
    const items = await airMetaNovels.search(QIDIAN, 'qidian', '诡秘')
    expect(items.map((item) => [item.mediaKey, item.status])).toEqual([['qidian:novel:1010868264', 'finished']])
  })

  it('keeps the original chart order and first appearance of each novel', async () => {
    stubFetch((url) => {
      expect(url).toBe(`${JJWXC}/charts/monthly`)
      return Response.json({
        items: [
          { id: '7', title: 'First' },
          { id: '4', title: 'Second' },
          { id: '7', title: 'Duplicate' },
          { id: 'missing-title' },
        ],
      })
    })
    const items = await airMetaNovels.chart(JJWXC, 'jjwxc', 'monthly')
    expect(items.map((item) => [item.mediaKey, item.title])).toEqual([
      ['jjwxc:novel:7', 'First'],
      ['jjwxc:novel:4', 'Second'],
    ])
  })

  it('says not found for a novel AirMeta has not, and unavailable when it cannot be read', async () => {
    stubFetch(() => new Response('{}', { status: 404 }))
    await expect(airMetaNovels.novel(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 404 })
    stubFetch(() => new Response('{}', { status: 502 }))
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 502 })
    stubFetch(() => Response.json({ items: 'none' }))
    await expect(airMetaNovels.search(QIDIAN, 'qidian', 'x')).resolves.toEqual([])
    await expect(airMetaNovels.chart(QIDIAN, 'qidian', 'yuepiao')).rejects.toMatchObject({ status: 502 })
    stubFetch(() => Response.json({ title: '无号' }))
    await expect(airMetaNovels.novel(QIDIAN, 'qidian', '1')).rejects.toBeInstanceOf(NovelProviderError)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network')
      }),
    )
    await expect(airMetaNovels.novel(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 502 })
    stubFetch(() => Response.json({}))
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).resolves.toEqual([])
  })
})
