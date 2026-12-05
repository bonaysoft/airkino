import { afterEach, describe, expect, it, vi } from 'vitest'
import { bookAddonsProvider, toIsbn13 } from './book-addons'

afterEach(() => vi.unstubAllGlobals())

const DOUBAN = 'https://airmeta.airkino.test/v1/doubanbook'
const GOOGLE = 'https://airmeta.airkino.test/v1/googlebooks'

function stubFetch(handler: (url: string) => Response) {
  const fetch = vi.fn(async (input: string | URL, _init?: RequestInit) => handler(input.toString()))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

// Trimmed from AirMeta's answer for subject/2567698.
const threeBody = {
  id: '2567698',
  title: '三体',
  subtitle: null,
  originalTitle: null,
  authors: [{ id: '4561353', personageId: null, name: '刘慈欣', path: 'author/4561353' }],
  translators: [],
  publisher: '重庆出版社',
  publishDate: '2008-1',
  pages: 302,
  isbn: '9787536692930',
  series: { id: '38', name: '中国科幻基石丛书' },
  rating: 8.9,
  votes: 519786,
  cover: 'https://img9.doubanio.com/view/subject/l/public/s2768378.jpg',
  summary: '文化大革命如火如荼进行的同时……',
}

describe('Douban Book', () => {
  it('propagates an aborted search without reporting a busy response', async () => {
    const signal = AbortSignal.abort()
    const onBusy = vi.fn()
    stubFetch(() => new Response(null, { status: 429 }))

    await expect(bookAddonsProvider.doubanSearch(DOUBAN, '三体', { signal, onBusy })).rejects.toBe(signal.reason)
    expect(onBusy).not.toHaveBeenCalled()
  })

  it('reads a book by ISBN in Airkino’s shape', async () => {
    const fetch = stubFetch(() => Response.json(threeBody))
    await expect(bookAddonsProvider.doubanByIsbn(DOUBAN, '7536692935')).resolves.toEqual({
      id: '2567698',
      title: '三体',
      subtitle: null,
      originalTitle: null,
      authors: ['刘慈欣'],
      authorRefs: [{ name: '刘慈欣', id: 'douban-4561353' }],
      translators: [],
      publisher: '重庆出版社',
      publishDate: '2008-1',
      pages: 302,
      isbn: '9787536692930',
      series: '中国科幻基石丛书',
      rating: 8.9,
      votes: 519786,
      coverUrl: 'https://img9.doubanio.com/view/subject/l/public/s2768378.jpg',
      summary: '文化大革命如火如荼进行的同时……',
    })
    expect(fetch).toHaveBeenCalledWith(`${DOUBAN}/isbn/9787536692930`, expect.anything())
  })

  it('ignores the other book Douban sends for an ISBN it does not know', async () => {
    stubFetch(() => Response.json({ ...threeBody, isbn: '9787536692930' }))
    await expect(bookAddonsProvider.doubanByIsbn(DOUBAN, '9780000000002')).resolves.toBeNull()
  })

  it('answers null when AirMeta cannot be read', async () => {
    stubFetch(() => new Response('down', { status: 502 }))
    await expect(bookAddonsProvider.doubanByIsbn(DOUBAN, '9787536692930')).resolves.toBeNull()
    await expect(bookAddonsProvider.doubanSearch(DOUBAN, '三体')).resolves.toEqual([])
  })

  it('throws not found for a Douban book that does not exist', async () => {
    stubFetch(() => new Response('{}', { status: 404 }))
    await expect(bookAddonsProvider.doubanBook(DOUBAN, '1')).rejects.toMatchObject({ status: 404 })
  })

  it('reads the author and year of each search hit', async () => {
    stubFetch(() =>
      Response.json({
        title: 'search',
        items: [
          {
            id: '3266609',
            title: '流浪地球',
            cover: 'c.jpg',
            rating: 8.4,
            votes: 65015,
            info: '刘慈欣 / 长江文艺出版社 / 2008',
          },
          {
            id: '35424675',
            title: '吞食者',
            cover: null,
            rating: null,
            votes: null,
            info: '刘慈欣 原著 / 谢倩雪 / 中信出版社 / 2021',
          },
          { id: '36740590', title: '赡养人类', cover: null, rating: 8.2, votes: 2026, info: '刘慈欣 / 2015' },
          { id: 'x', title: 'Not a book', info: '' },
        ],
      }),
    )
    const hits = await bookAddonsProvider.doubanSearch(DOUBAN, '刘慈欣')
    expect(hits.map((hit) => [hit.id, hit.authors, hit.year])).toEqual([
      ['3266609', ['刘慈欣'], 2008],
      ['35424675', ['刘慈欣'], 2021],
      ['36740590', ['刘慈欣'], 2015],
    ])
  })
})

describe('Douban book lists', () => {
  it('reads the Top 250 from a start, and new books, with their large covers', async () => {
    const fetch = stubFetch((url) =>
      Response.json({
        title: url.includes('top250') ? '豆瓣读书 Top 250' : '豆瓣-新书速递',
        items: url.includes('top250')
          ? [
              {
                rank: 26,
                id: '1003479',
                title: '中国历代政治得失',
                cover: 'https://img9.doubanio.com/view/subject/s/public/s1319205.jpg',
                rating: 9.2,
                votes: 85773,
                info: '钱穆 / 生活·读书·新知三联书店 / 2001 / 12.00元',
              },
            ]
          : [
              {
                rank: null,
                id: '38176014',
                title: '咚咚吊桥，坠落',
                cover: 'https://img3.doubanio.com/view/subject/s/public/s35659678.jpg',
                rating: 7.5,
                votes: 288,
                info: '[日] 绫辻行人 / 2026-10 / 新星出版社 / 56.00元 / 平装',
              },
              { id: '38632499', title: '白痴', cover: null, info: '[俄]陀思妥耶夫斯基 / 2026-10 / 江苏凤凰文艺出版社' },
            ],
      }),
    )
    const top = await bookAddonsProvider.doubanList(DOUBAN, 'top250', 25)
    const latest = await bookAddonsProvider.doubanList(DOUBAN, 'latest', 0)

    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([`${DOUBAN}/top250?start=25`, `${DOUBAN}/latest`])
    expect(top).toEqual([
      {
        id: '1003479',
        title: '中国历代政治得失',
        authors: ['钱穆'],
        year: 2001,
        coverUrl: 'https://img9.doubanio.com/view/subject/l/public/s1319205.jpg',
        rating: 9.2,
        votes: 85773,
      },
    ])
    expect(latest.map((hit) => [hit.id, hit.authors, hit.year, hit.coverUrl])).toEqual([
      ['38176014', ['绫辻行人'], 2026, 'https://img3.doubanio.com/view/subject/l/public/s35659678.jpg'],
      ['38632499', ['陀思妥耶夫斯基'], 2026, null],
    ])
  })

  it('throws when the list cannot be read', async () => {
    stubFetch(() => new Response('down', { status: 502 }))
    await expect(bookAddonsProvider.doubanList(DOUBAN, 'latest', 0)).rejects.toMatchObject({ status: 502 })
  })
})

describe('Google Books', () => {
  it('reads the volume of that ISBN, skipping ones that only mention it', async () => {
    const fetch = stubFetch(() =>
      Response.json({
        items: [
          { id: 'other', volumeInfo: { title: 'Mentions it', industryIdentifiers: [] } },
          {
            id: 'TiZHrgEACAAJ',
            volumeInfo: {
              title: 'The Three-Body Problem',
              authors: ['Cixin Liu'],
              publisher: 'Tor',
              pageCount: 416,
              averageRating: 4,
              ratingsCount: 120,
              language: 'en',
              industryIdentifiers: [
                { type: 'ISBN_10', identifier: '0765382032' },
                { type: 'ISBN_13', identifier: '9780765382030' },
              ],
              imageLinks: { thumbnail: 'http://books.google.com/books/content?id=TiZHrgEACAAJ&img=1' },
            },
          },
        ],
      }),
    )
    await expect(bookAddonsProvider.googleByIsbn(GOOGLE, '9780765382030')).resolves.toMatchObject({
      id: 'TiZHrgEACAAJ',
      pageCount: 416,
      averageRating: 4,
      isbns: ['9780765382030'],
      coverUrl: 'https://books.google.com/books/content?id=TiZHrgEACAAJ&img=1',
    })
    expect(fetch).toHaveBeenCalledWith(`${GOOGLE}/volumes?q=isbn:9780765382030`, expect.anything())
  })
})

describe('ISBN-13', () => {
  it('converts an ISBN-10 and rejects anything else', () => {
    expect(toIsbn13('7-5366-9293-5')).toBe('9787536692930')
    expect(toIsbn13('986120606X')).toBe('9789861206066')
    expect(toIsbn13('9787536692930')).toBe('9787536692930')
    expect(toIsbn13('12345')).toBeNull()
  })
})

describe('Douban covers', () => {
  const cover = 'https://img3.doubanio.com/view/subject/l/public/s2768378.jpg'

  it("reads a cover with Douban's Referer and lets browsers keep it", async () => {
    const fetch = stubFetch(() => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } }))
    const response = await bookAddonsProvider.doubanCover(cover)
    expect(response?.headers.get('Content-Type')).toBe('image/jpeg')
    expect(response?.headers.get('Cache-Control')).toContain('immutable')
    expect(await response?.text()).toBe('jpeg')
    expect(fetch.mock.calls[0][1]).toMatchObject({ headers: { Referer: 'https://book.douban.com/' } })
  })

  it('reads nothing but Douban covers', async () => {
    const fetch = stubFetch(() => new Response('x', { headers: { 'Content-Type': 'image/jpeg' } }))
    await expect(bookAddonsProvider.doubanCover('https://example.com/a.jpg')).resolves.toBeNull()
    await expect(
      bookAddonsProvider.doubanCover('https://img3.doubanio.com.evil.test/view/subject/l/public/a.jpg'),
    ).resolves.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('answers null when Douban refuses', async () => {
    stubFetch(() => new Response('teapot', { status: 418 }))
    await expect(bookAddonsProvider.doubanCover(cover)).resolves.toBeNull()
  })
})

describe('Douban authors', () => {
  it("reads a page of an author's books, with Douban's own page size", async () => {
    const fetch = stubFetch(() =>
      Response.json({
        id: '4561353',
        personageId: '27484095',
        name: '刘慈欣 Cixin Liu',
        total: 139,
        items: [
          {
            id: '3066477',
            title: '三体Ⅱ',
            cover: 'https://img3.doubanio.com/view/subject/l/public/s3078482.jpg',
            rating: 9.3,
            votes: 320054,
            info: '刘慈欣 / 重庆出版社 / 2008',
          },
        ],
      }),
    )
    const works = await bookAddonsProvider.doubanAuthorWorks(DOUBAN, '4561353', 2)
    expect(fetch.mock.calls[0][0]).toBe(`${DOUBAN}/author/4561353/books?start=10`)
    expect(works).toEqual({
      id: '4561353',
      personageId: '27484095',
      name: '刘慈欣 Cixin Liu',
      total: 139,
      pageSize: 10,
      items: [
        {
          id: '3066477',
          title: '三体Ⅱ',
          authors: ['刘慈欣'],
          year: 2008,
          coverUrl: 'https://img3.doubanio.com/view/subject/l/public/s3078482.jpg',
          rating: 9.3,
          votes: 320054,
        },
      ],
    })
  })

  it("reads a Douban author's books newest first [spec: books/author-follow]", async () => {
    const fetch = stubFetch(() => Response.json({ name: '刘慈欣', total: 0, items: [] }))
    await bookAddonsProvider.doubanAuthorWorks(DOUBAN, '4561353', 1, 'newest')
    await bookAddonsProvider.doubanAuthorWorks(DOUBAN, '4561353', 3, 'newest')
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      `${DOUBAN}/author/4561353/books?sortby=time`,
      `${DOUBAN}/author/4561353/books?sortby=time&start=20`,
    ])
  })

  it('throws not found for an author Douban does not have', async () => {
    stubFetch(() => new Response('', { status: 404 }))
    await expect(bookAddonsProvider.doubanAuthorWorks(DOUBAN, '1', 1)).rejects.toMatchObject({ status: 404 })
  })

  it("reads a person's photo, biography and birth year", async () => {
    stubFetch(() =>
      Response.json({
        id: '27484095',
        name: '刘慈欣',
        latinName: 'Cixin Liu',
        photo: 'https://img3.doubanio.com/view/personage/l/public/b0abd4f5c19e302e1080e5ef3356be1b.jpg',
        bio: '中国当代科幻小说的主要代表作家。',
        facts: [
          ['性别', '男'],
          ['出生日期', '1963年6月23日'],
        ],
      }),
    )
    await expect(bookAddonsProvider.doubanPersonage(DOUBAN, '27484095')).resolves.toEqual({
      id: '27484095',
      name: '刘慈欣',
      latinName: 'Cixin Liu',
      photoUrl: 'https://img3.doubanio.com/view/personage/l/public/b0abd4f5c19e302e1080e5ef3356be1b.jpg',
      bio: '中国当代科幻小说的主要代表作家。',
      birthYear: 1963,
    })
    stubFetch(() => new Response('', { status: 404 }))
    await expect(bookAddonsProvider.doubanPersonage(DOUBAN, '1')).resolves.toBeNull()
  })

  it("credits a book's authors by their Douban author ids", async () => {
    stubFetch(() => Response.json(threeBody))
    const edition = await bookAddonsProvider.doubanBook(DOUBAN, '2567698')
    expect(edition.authorRefs).toEqual([{ name: '刘慈欣', id: 'douban-4561353' }])
  })

  it('reads a person photo through the cover proxy', async () => {
    stubFetch(() => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } }))
    const photo = await bookAddonsProvider.doubanCover(
      'https://img3.doubanio.com/view/personage/l/public/b0abd4f5c19e302e1080e5ef3356be1b.jpg',
    )
    expect(photo?.status).toBe(200)
  })
})
