import type { NovelChapter, NovelDetails, NovelFollow, Subscription } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const KEY = 'qidian:novel:1010868264'

const novel: NovelDetails = {
  mediaKey: KEY,
  platform: 'qidian',
  id: '1010868264',
  title: '诡秘之主',
  author: '爱潜水的乌贼',
  coverUrl: 'https://bookcover.yuewen.com/qdbimg/349573/1010868264/300',
  synopsis: '蒸汽与机械的浪潮中，谁能触及非凡？',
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
}

const chapter = (id: string, volume: string | null, title: string, vip = false): NovelChapter => ({
  id,
  volume,
  title,
  words: 3000,
  publishedAt: '2018-04-01T12:28:26+08:00',
  vip,
  url: `https://www.qidian.com/chapter/1010868264/${id}/`,
})

const chapters = [
  chapter('402733549', '小丑', '第一章 绯红'),
  chapter('402760766', '小丑', '第二章 情况'),
  chapter('500000001', '无面人', '第一百章 新的开始', true),
  chapter('736925757', '第八部 愚者', '新番外发布'),
]

/** Novels shows when AirMeta offers its catalogue. */
function enableNovels(enabled = true) {
  const source = { connection: 'proxy', configured: true, proxyAvailable: true }
  server.use(
    http.get('/api/config', () =>
      HttpResponse.json({
        tmdb: { ...source, language: 'en-US' },
        musicbrainz: source,
        openlibrary: source,
        novelsEnabled: enabled,
      }),
    ),
  )
}

beforeEach(() => enableNovels())

it.each([
  '/novels/discover',
  '/novels/qidian-1010868264',
])('skips catalogue requests at %s while unavailable', async (path) => {
  enableNovels(false)
  const readCatalogue = vi.fn(() => HttpResponse.json({}, { status: 503 }))
  server.use(http.get('/api/catalog/*', readCatalogue))
  renderApp(path)
  expect(await screen.findByText('The novel catalogue is unavailable.')).toBeInTheDocument()
  expect(readCatalogue).not.toHaveBeenCalled()
})

const key = (param: unknown) => decodeURIComponent(String(param))

function asSubscription(follow: NovelFollow): Subscription {
  return {
    id: `s-${follow.mediaKey}`,
    subject: 'novel',
    subjectKey: follow.mediaKey,
    mode: 'notify',
    scope: null,
    bookFormats: null,
    title: follow.title,
    subtitle: follow.author,
    imageUrl: follow.coverUrl,
    newCount: follow.newChapters,
    endedAt: follow.endedAt,
    createdAt: follow.followedAt,
  }
}

function serveNovel(saved: string[] = []) {
  const puts: string[] = []
  server.use(
    http.get('/api/subscriptions', () => HttpResponse.json({ items: [] })),
    http.get('/api/catalog/novels/:mediaKey', ({ params }) =>
      params.mediaKey === KEY
        ? HttpResponse.json(novel)
        : HttpResponse.json({ title: 'Novel not found', status: 404 }, { status: 404 }),
    ),
    http.get('/api/catalog/novels/:mediaKey/chapters', () => HttpResponse.json({ items: chapters })),
    http.get('/api/library/states', () =>
      HttpResponse.json({
        items: saved.map((mediaKey) => ({
          mediaKey,
          id: null,
          kind: 'novel',
          readingCard: {
            kind: 'novel',
            title: novel.title,
            author: novel.author,
            coverUrl: novel.coverUrl,
            platform: novel.platform,
            status: novel.status,
          },
          savedAt: '2026-12-04T00:00:00Z',
          watchedAt: null,
          updatedAt: '2026-12-04T00:00:00Z',
        })),
      }),
    ),
    http.put('/api/library/items/:mediaKey', async ({ params }) => {
      puts.push(String(params.mediaKey))
      return HttpResponse.json({
        mediaKey: params.mediaKey,
        id: null,
        kind: 'novel',
        savedAt: '2026-12-04T00:00:00Z',
        watchedAt: null,
        updatedAt: '2026-12-04T00:00:00Z',
      })
    }),
  )
  return puts
}

describe('Novels', () => {
  it('shows a novel with its details and its chapters by volume, and saves it [spec: novels/novel-page]', async () => {
    const puts = serveNovel()
    renderApp('/novels/qidian-1010868264')

    expect(await screen.findByRole('heading', { level: 1, name: '诡秘之主' })).toBeInTheDocument()
    expect(screen.getByText('爱潜水的乌贼')).toBeInTheDocument()
    // The chapter list, once read, counts the chapters.
    expect(await screen.findByText('Qidian · Completed · 4.5M characters · 4 chapters')).toBeInTheDocument()
    expect(
      within(screen.getByRole('list', { name: 'Tags' }))
        .getAllByRole('listitem')
        .map((tag) => tag.textContent),
    ).toEqual(['玄幻', '异世大陆'])
    expect(screen.getByText('蒸汽与机械的浪潮中，谁能触及非凡？')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Read on Qidian' })).toHaveAttribute('href', novel.url)
    const latest = screen.getByRole('link', { name: /Latest\s*新番外发布/ })
    expect(latest).toHaveAttribute('href', 'https://www.qidian.com/chapter/1010868264/736925757/')

    const list = await screen.findByRole('region', { name: 'Chapters' })
    const volumes = list.querySelectorAll('details')
    expect([...volumes].map((volume) => volume.querySelector('summary')?.textContent)).toEqual([
      '小丑2 chapters',
      '无面人1 chapter',
      '第八部 愚者1 chapter',
    ])
    // The first and the latest volume start open.
    expect([...volumes].map((volume) => volume.open)).toEqual([true, false, true])
    const paid = within(list).getByRole('link', { name: /第一百章 新的开始/ })
    expect(paid).toHaveAttribute('href', 'https://www.qidian.com/chapter/1010868264/500000001/')
    expect(paid).toHaveAttribute('target', '_blank')
    expect(paid).toHaveTextContent('3')
    expect(within(paid).getByText('VIP')).toBeInTheDocument()
    expect(within(list).getByRole('link', { name: /第一章 绯红/ })).not.toHaveTextContent('VIP')

    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0])
    await waitFor(() => expect(puts).toEqual([KEY]))
  })

  it('finds no novel at an address that names none', async () => {
    serveNovel()
    renderApp('/novels/fanqie-1')
    expect(await screen.findByText('Media not found.')).toBeInTheDocument()
  })

  it('renders the saved response on Saved without requesting another details response', async () => {
    serveNovel()
    const details = vi.fn(() => HttpResponse.json(novel))
    let saved: unknown[] = []
    server.use(
      http.get('/api/catalog/novels/:mediaKey', details),
      http.get('/api/library/states', () => HttpResponse.json({ items: saved })),
      http.put('/api/library/items/:mediaKey', async ({ request }) => {
        const { readingPreview } = (await request.json()) as { readingPreview?: { title: string; coverUrl: string } }
        expect(readingPreview).toEqual({ title: novel.title, coverUrl: novel.coverUrl })
        const row = {
          mediaKey: KEY,
          id: null,
          kind: 'novel',
          watchedAt: null,
          savedAt: '2026-12-05T00:00:00Z',
          updatedAt: '2026-12-05T00:00:00Z',
          readingCard: { ...readingPreview, kind: 'novel', author: '', status: null, platform: 'qidian' },
        }
        saved = [row]
        return HttpResponse.json(row)
      }),
    )
    const { router } = renderApp('/novels/qidian-1010868264')
    await screen.findByRole('heading', { name: novel.title })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('button', { name: 'Remove from Saved' })
    details.mockClear()
    await router.navigate('/novels/saved')
    expect(await screen.findByRole('link', { name: new RegExp(novel.title) })).toBeInTheDocument()
    expect(details).not.toHaveBeenCalled()
  })

  it('lists the saved novels in Saved', async () => {
    serveNovel([KEY])
    const detail = vi.fn(() => HttpResponse.json(novel))
    const follows = vi.fn(() => HttpResponse.json({ items: [] }))
    server.use(http.get('/api/catalog/novels/:mediaKey', detail), http.get('/api/subscriptions', follows))
    renderApp('/novels/saved')
    expect(await screen.findByRole('heading', { level: 1, name: 'Novels' })).toBeInTheDocument()
    expect(await screen.findByText('诡秘之主')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /诡秘之主/ })).toHaveAttribute('href', '/novels/qidian-1010868264')
    expect(detail).not.toHaveBeenCalled()
    expect(follows).not.toHaveBeenCalled()
  })

  it('shows available charts in rank order and opens a full chart [spec: novels/discover-charts]', async () => {
    const second = { ...novel, id: '1010868265', mediaKey: 'qidian:novel:1010868265', title: '第二本' }
    server.use(
      http.get('/api/catalog/novel-charts/:id', ({ params }) =>
        params.id === 'qidian-monthly-tickets'
          ? HttpResponse.json({ items: [novel, second] })
          : new HttpResponse(null, { status: 404 }),
      ),
    )
    const { router } = renderApp('/novels/discover')
    const rail = await screen.findByRole('region', { name: 'Qidian Monthly Tickets' })
    const novels = within(rail).getAllByRole('link', { name: /诡秘之主|第二本/ })
    expect(novels.map((link) => link.getAttribute('href'))).toEqual([
      '/novels/qidian-1010868264',
      '/novels/qidian-1010868265',
    ])
    fireEvent.click(within(rail).getByRole('link', { name: 'View full Qidian Monthly Tickets' }))
    expect(await screen.findByRole('link', { name: 'Back to charts' })).toHaveAttribute('href', '/novels/discover')
    expect(router.state.location.search).toBe('?chart=qidian-monthly-tickets')
    expect(screen.getAllByRole('link', { name: /诡秘之主|第二本/ })).toHaveLength(2)
  })

  it('filters ranked novels by platform and tag [spec: novels/discover-filters]', async () => {
    const second = { ...novel, id: '1010868265', mediaKey: 'qidian:novel:1010868265', title: '第二本', tags: ['仙侠'] }
    const jjwxc = { ...novel, id: '7', platform: 'jjwxc', mediaKey: 'jjwxc:novel:7', title: '晋江作品', tags: ['言情'] }
    server.use(
      http.get('/api/catalog/novel-genres', () => HttpResponse.json({ available: true, items: [] })),
      http.get('/api/catalog/novel-charts/:id', ({ params }) => {
        if (params.id === 'qidian-monthly-tickets') return HttpResponse.json({ items: [novel, second] })
        if (params.id === 'jjwxc-monthly') return HttpResponse.json({ items: [jjwxc] })
        return new HttpResponse(null, { status: 404 })
      }),
    )
    const { router } = renderApp('/novels/discover')
    expect(await screen.findByText('晋江作品')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: 'Chart tag' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '仙侠' }))
    fireEvent.click(screen.getByRole('button', { name: 'Qidian' }))
    expect(screen.queryByText('晋江作品')).not.toBeInTheDocument()
    expect(new URLSearchParams(router.state.location.search).get('platform')).toBe('qidian')
    expect(new URLSearchParams(router.state.location.search).get('tag')).toBe('仙侠')
    expect(screen.queryByText('诡秘之主')).not.toBeInTheDocument()
    expect(screen.getByText('第二本')).toBeInTheDocument()
    const chartLink = screen.getByRole('link', { name: 'View full Qidian Monthly Tickets' })
    fireEvent.click(chartLink)
    expect(await screen.findByRole('link', { name: 'Back to charts' })).toHaveAttribute(
      'href',
      `/novels/discover?tag=${encodeURIComponent('仙侠')}&platform=qidian`,
    )
    expect(router.state.location.search).toContain('chart=qidian-monthly-tickets')
    expect(screen.queryByText('诡秘之主')).not.toBeInTheDocument()
  })

  it('browses the AirMeta catalogue by genre and shows the platform [spec: novels/airmeta-catalogue]', async () => {
    const credit = 'https://catalogue.example.test/books/1010868264'
    const catalogueRequests: URLSearchParams[] = []
    server.use(
      http.get('/api/catalog/novel-genres', () =>
        HttpResponse.json({ available: true, items: [{ zh: '玄幻', en: 'Fantasy' }] }),
      ),
      http.get('/api/catalog/novel-catalogue', ({ request }) => {
        const params = new URL(request.url).searchParams
        catalogueRequests.push(params)
        return HttpResponse.json({
          items: [{ ...novel, attributionUrl: credit }],
          page: Number(params.get('page')),
          totalPages: 51,
        })
      }),
      http.get('/api/catalog/novel-charts/:id', () => HttpResponse.json({ items: [] })),
    )
    const { router } = renderApp('/novels/discover?platform=qidian&page=50')
    fireEvent.click(await screen.findByRole('button', { name: 'Catalogue' }))
    expect(await screen.findByRole('link', { name: 'catalogue.example.test' })).toHaveAttribute('href', credit)
    expect(screen.getByText('Qidian · Completed')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Next page' }))
    await waitFor(() => expect(catalogueRequests.at(-1)?.get('page')).toBe('51'))
    expect(new URLSearchParams(router.state.location.search).get('page')).toBe('51')
    fireEvent.click(await screen.findByRole('button', { name: 'Genre' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Fantasy' }))
    expect(router.state.location.search).toBe(`?platform=qidian&view=catalogue&genre=${encodeURIComponent('玄幻')}`)
    await waitFor(() => expect(catalogueRequests.at(-1)?.get('genre')).toBe('玄幻'))
    expect(await screen.findByRole('link', { name: 'Next page' })).toHaveAttribute(
      'href',
      `/novels/discover?platform=qidian&view=catalogue&genre=${encodeURIComponent('玄幻')}&page=2`,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Charts' }))
    expect(router.state.location.search).toBe('?platform=qidian')
  })

  it('preserves old search links and offers a return to charts', async () => {
    serveNovel()
    const queries: string[] = []
    server.use(
      http.get('/api/catalog/novels', ({ request }) => {
        queries.push(new URL(request.url).searchParams.get('q') ?? '')
        return HttpResponse.json({ items: [novel] })
      }),
    )
    const { router } = renderApp('/novels?q=原查询')
    expect(await screen.findByRole('link', { name: 'Discover' })).toHaveAttribute('aria-current', 'page')
    expect(router.state.location.pathname).toBe('/novels/discover')
    expect(await screen.findByText('诡秘之主')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /原查询/ })).toHaveAttribute('href', '/novels/discover')
    expect(new URLSearchParams(router.state.location.search).get('q')).toBe('原查询')
    expect(queries).toEqual(['原查询'])
    expect(screen.getByText('Qidian · Completed')).toBeInTheDocument()
  })

  it('follows a serializing novel from its page, and clears its new chapters when opened [spec: novels/following-view]', async () => {
    enableNovels()
    serveNovel()
    const follows: NovelFollow[] = []
    const calls: string[] = []
    const record = (newChapters: number): NovelFollow => ({
      mediaKey: KEY,
      platform: 'qidian',
      id: '1010868264',
      title: '诡秘之主',
      author: '爱潜水的乌贼',
      coverUrl: null,
      newChapters,
      endedAt: null,
      followedAt: '2026-12-04T00:00:00Z',
    })
    server.use(
      http.get('/api/catalog/novels/:mediaKey', () => HttpResponse.json({ ...novel, status: 'serializing' })),
      http.get('/api/subscriptions', () => HttpResponse.json({ items: follows.map(asSubscription) })),
      http.put('/api/subscriptions/:mediaKey', ({ params }) => {
        calls.push(`PUT ${key(params.mediaKey)}`)
        follows.push(record(2))
        return HttpResponse.json(asSubscription(record(2)))
      }),
      http.post('/api/subscriptions/:mediaKey/seen', ({ params }) => {
        calls.push(`SEEN ${key(params.mediaKey)}`)
        follows[0] = record(0)
        return new HttpResponse(null, { status: 204 })
      }),
      http.delete('/api/subscriptions/:mediaKey', ({ params }) => {
        calls.push(`DELETE ${key(params.mediaKey)}`)
        follows.length = 0
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/novels/qidian-1010868264')
    fireEvent.click(await screen.findByRole('button', { name: 'Follow' }))
    // Following, with new chapters waiting: the open page clears them.
    const following = await screen.findByRole('button', { name: 'Following' })
    expect(following).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(calls).toEqual([`PUT ${KEY}`, `SEEN ${KEY}`]))
    fireEvent.click(following)
    expect(await screen.findByRole('button', { name: 'Follow' })).toBeInTheDocument()
    expect(calls.at(-1)).toBe(`DELETE ${KEY}`)
  })

  it('offers no follow on a finished novel', async () => {
    enableNovels()
    serveNovel()
    renderApp('/novels/qidian-1010868264')
    expect(await screen.findByRole('heading', { level: 1, name: '诡秘之主' })).toBeInTheDocument()
    await screen.findByText('Qidian · Completed · 4.5M characters · 4 chapters')
    expect(screen.queryByRole('button', { name: 'Follow' })).not.toBeInTheDocument()
  })

  it('lists the followed novels with their new chapters under Saved › Following [spec: novels/following-view]', async () => {
    enableNovels()
    serveNovel()
    const follow = (mediaKey: string, title: string, newChapters: number, endedAt: string | null): NovelFollow => ({
      mediaKey,
      platform: mediaKey.startsWith('jjwxc') ? 'jjwxc' : 'qidian',
      id: mediaKey.split(':')[2] as string,
      title,
      author: '作者',
      coverUrl: null,
      newChapters,
      endedAt,
      followedAt: '2026-12-04T00:00:00Z',
    })
    let follows = [
      follow('qidian:novel:1', '宿命之环', 3, null),
      follow('jjwxc:novel:2', '晋江的书', 0, null),
      follow('qidian:novel:3', '完本的书', 1, '2026-12-04T10:00:00Z'),
    ]
    const deleted: string[] = []
    server.use(
      http.get('/api/subscriptions', () => HttpResponse.json({ items: follows.map(asSubscription) })),
      http.delete('/api/subscriptions/:mediaKey', ({ params }) => {
        deleted.push(key(params.mediaKey))
        follows = follows.filter((item) => item.mediaKey !== key(params.mediaKey))
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { router } = renderApp('/novels/saved')
    fireEvent.click(await screen.findByRole('button', { name: /Following/ }))
    expect(router.state.location.search).toBe('?view=following')
    const list = await screen.findByRole('region', { name: 'Novels you follow' })
    const ring = within(list).getByRole('article', { name: '宿命之环' })
    expect(within(ring).getByText('Qidian · 3 new chapters')).toBeInTheDocument()
    expect(within(ring).getByRole('link', { name: /宿命之环/ })).toHaveAttribute('href', '/novels/qidian-1')
    expect(within(list).getByText('JJWXC · No new chapters')).toBeInTheDocument()
    const ended = within(list).getByRole('article', { name: '完本的书' })
    expect(within(ended).getByText('Qidian · Completed · no longer followed')).toBeInTheDocument()

    fireEvent.click(within(ring).getByRole('button', { name: 'Stop following' }))
    await waitFor(() => expect(within(list).queryByRole('article', { name: '宿命之环' })).not.toBeInTheDocument())
    expect(deleted).toEqual(['qidian:novel:1'])
    fireEvent.click(within(ended).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(deleted).toEqual(['qidian:novel:1', 'qidian:novel:3']))
  })

  it('says when no novel is followed', async () => {
    enableNovels()
    serveNovel()
    renderApp('/novels/saved?view=following')
    expect(
      await screen.findByText('You follow no novels yet. Choose Follow on a novel to be told of its new chapters.'),
    ).toBeInTheDocument()
  })

  it('shows no follow and no Following view while the AirMeta catalogue is unavailable', async () => {
    enableNovels(false)
    serveNovel([KEY])
    server.use(http.get('/api/catalog/novels/:mediaKey', () => HttpResponse.json({ ...novel, status: 'serializing' })))
    renderApp('/novels/saved?view=following')
    expect(await screen.findByText('诡秘之主')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Following/ })).not.toBeInTheDocument()
  })
})
