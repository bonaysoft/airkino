import { afterEach, describe, expect, it, vi } from 'vitest'
import { airMetaNovels, createAirMetaNovelChapterLists } from './novels'

afterEach(() => vi.unstubAllGlobals())

const QIDIAN = 'https://airmeta.airkino.test/v1/qidian'
const JJWXC = 'https://airmeta.airkino.test/v1/jjwxc'

function stubFetch(handler: (url: string) => Response) {
  const fetch = vi.fn(async (input: string | URL) => handler(input.toString()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('AirMeta novels', () => {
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

  it('reports missing, unreachable and incomplete chapter lists', async () => {
    stubFetch(() => new Response('{}', { status: 404 }))
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 404 })
    stubFetch(() => new Response('{}', { status: 502 }))
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 502 })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network')
      }),
    )
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).rejects.toMatchObject({ status: 502 })
    stubFetch(() => Response.json({}))
    await expect(airMetaNovels.chapters(QIDIAN, 'qidian', '1')).resolves.toEqual([])
  })
})

describe('AirMeta chapter directories in a batch', () => {
  it("reads followed novels' chapter lists in one batch, a list that could not be read as null", async () => {
    const batch = vi.fn(async (reads: Array<{ provider: string; path: string }>) =>
      reads.map(({ path }) => {
        if (path === 'novels/1/chapters') return { status: 200, body: { chapters: [{ id: 'c1', title: '第一章' }] } }
        if (path === 'novels/2/chapters') return { status: 200, body: {} }
        return { status: 404, body: null }
      }),
    )
    const lists = createAirMetaNovelChapterLists({ batch })
    await expect(lists.read([])).resolves.toEqual([])
    expect(batch).not.toHaveBeenCalled()
    const read = await lists.read([
      { platform: 'qidian', id: '1' },
      { platform: 'jjwxc', id: '2' },
      { platform: 'qidian', id: '3' },
    ])
    expect(batch).toHaveBeenCalledExactlyOnceWith([
      { provider: 'qidian', path: 'novels/1/chapters' },
      { provider: 'jjwxc', path: 'novels/2/chapters' },
      { provider: 'qidian', path: 'novels/3/chapters' },
    ])
    expect(read[0]).toMatchObject([{ id: 'c1', title: '第一章', url: 'https://www.qidian.com/chapter/1/c1/' }])
    expect(read.slice(1)).toEqual([null, null])
  })
})
