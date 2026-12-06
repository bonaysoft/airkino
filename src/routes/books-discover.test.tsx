import type { LibraryBook } from '@shared/types/library'
import type { BookSearchItem } from '@shared/types/metadata'
import { BOOK_DISCOVER_SUBJECTS } from '@shared/types/views'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { readsChinese } from './books-discover'

afterEach(() => vi.restoreAllMocks())

function item(mediaKey: string, title: string, extra: Partial<BookSearchItem> = {}): BookSearchItem {
  return {
    mediaKey,
    title,
    authors: ['Someone'],
    languages: [],
    firstPublishYear: 2001,
    coverUrl: null,
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
    ...extra,
  }
}

/** The drive holds 三体 by its Open Library work, half read. */
const held: LibraryBook = {
  mediaKey: 'openlibrary:work:OL17267881W',
  title: '三体',
  authors: ['刘慈欣'],
  firstPublishYear: 2008,
  coverUrl: null,
  subjects: [],
  formats: ['ebook'],
  progress: [
    {
      format: 'ebook',
      fileId: '11111111-1111-4111-8111-111111111111',
      location: 'epubcfi(/6/14!/4/2:0)',
      fraction: 0.5,
      chapter: null,
      updatedAt: '2026-12-02T00:00:00.000Z',
    },
  ],
  addedAt: '2026-12-01T00:00:00.000Z',
}

const page = (items: BookSearchItem[], pageSize: number) => ({
  items: items.map((entry, index) => ({ rank: index + 1, item: { ...entry, links: {} } })),
  pagination: { page: 1, pageSize, totalItems: items.length, totalPages: 1 },
})

/** Each list names its books after itself; Douban's Top 250 lists 三体, which the drive holds. */
function serveLists() {
  const asked: URL[] = []
  const trending = [
    item('openlibrary:work:OL1W', 'Dune', { languages: ['eng', 'fre'] }),
    item('openlibrary:work:OL2W', 'Les Misérables', { languages: ['fre'] }),
  ]
  const top250 = [
    item('doubanbook:book:2567698', '三体', { authors: ['刘慈欣'], languages: ['chi'] }),
    item('doubanbook:book:1003479', '中国历代政治得失', { authors: ['钱穆'], languages: ['chi'] }),
  ]
  const recent = [item('doubanbook:book:38176014', '咚咚吊桥，坠落', { languages: ['chi'] })]
  server.use(
    http.get('/api/catalog/books/discover', () =>
      HttpResponse.json({
        shelves: {
          trending,
          'douban-top250': top250,
          'douban-new': recent,
          ...Object.fromEntries(
            BOOK_DISCOVER_SUBJECTS.map((subject) => [
              `subject-${subject}`,
              [item(`openlibrary:work:OL9${subject.length}W`, `${subject} book`)],
            ]),
          ),
        },
        library: [held],
      }),
    ),
    http.get('/api/book-library/books', () => HttpResponse.json({ items: [held] })),
    http.get('/api/charts/:chart/entries', ({ params, request }) => {
      const url = new URL(request.url)
      asked.push(url)
      const size = Number(url.searchParams.get('pageSize'))
      const entries =
        params.chart === 'books-trending' ? trending : params.chart === 'books-douban-top250' ? top250 : recent
      return HttpResponse.json(page(entries, size))
    }),
    http.get('/api/catalog/books', ({ request }) => {
      const url = new URL(request.url)
      asked.push(url)
      const subject = url.searchParams.get('subject')
      return HttpResponse.json({
        items: [{ ...item(`openlibrary:work:OL9${subject?.length}W`, `${subject} book`), links: {} }],
        pagination: { page: 1, pageSize: 24, totalItems: 1, totalPages: 1 },
      })
    }),
  )
  return asked
}

function railTitles(): string[] {
  return screen.getAllByRole('region').map((region) => region.getAttribute('aria-label') ?? '')
}

function browserLanguages(languages: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages)
}

describe('Books → Discover', () => {
  it("shows Open Library's trending books first, what the member is reading, Douban's lists and each subject as rails [spec: books/discover-rails-and-grid]", async () => {
    browserLanguages(['en-US'])
    serveLists()
    renderApp('/books/discover', { role: 'user' })

    expect(await screen.findByRole('region', { name: 'Science fiction' })).toBeInTheDocument()
    await screen.findByRole('region', { name: 'Douban Book Top 250' })
    await screen.findByRole('region', { name: 'Reading now' })
    expect(railTitles().slice(0, 7)).toEqual([
      'Trending on Open Library',
      'Reading now',
      'New on Douban Book',
      'Douban Book Top 250',
      'Browse by subject',
      'Fiction',
      'Science fiction',
    ])
    const trending = screen.getByRole('region', { name: 'Trending on Open Library' })
    await waitFor(() =>
      expect(within(trending).getByRole('link', { name: /Dune/ })).toHaveAttribute('href', '/books/OL1W'),
    )
    expect(within(trending).getByRole('link', { name: 'All' })).toHaveAttribute(
      'href',
      '/books/discover?chart=trending',
    )

    // Douban's books open at their clean Douban address at once; the one the drive holds says where the member is.
    const top = screen.getByRole('region', { name: 'Douban Book Top 250' })
    await waitFor(() =>
      expect(within(top).getByRole('link', { name: /中国历代政治得失/ })).toHaveAttribute(
        'href',
        '/books/douban-1003479',
      ),
    )
    expect(within(top).getByRole('link', { name: /三体/ })).toHaveAttribute('href', '/books/OL17267881W')
    expect(within(top).getByText('Ebook · Read 50%')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Reading now' })).getByRole('link', { name: 'All' }),
    ).toHaveAttribute('href', '/books?state=reading&sort=recent')
  })

  it("shows Douban's lists first to a reader in Chinese [spec: books/discover-rails-and-grid]", async () => {
    browserLanguages(['zh-CN', 'en'])
    serveLists()
    renderApp('/books/discover', { role: 'user' })

    await screen.findByRole('region', { name: 'Trending on Open Library' })
    await screen.findByRole('region', { name: 'New on Douban Book' })
    await screen.findByRole('region', { name: 'Reading now' })
    expect(railTitles().slice(0, 4)).toEqual([
      'New on Douban Book',
      'Reading now',
      'Douban Book Top 250',
      'Trending on Open Library',
    ])
  })

  it('turns into one grid once a chart, subject or language is chosen, kept in the address [spec: books/discover-rails-and-grid]', async () => {
    browserLanguages(['en-US'])
    const asked = serveLists()
    const { router } = renderApp('/books/discover', { role: 'user' })
    await screen.findByRole('region', { name: 'Trending on Open Library' })

    fireEvent.click(screen.getByRole('button', { name: 'Subject' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'History' }))
    await waitFor(() => expect(router.state.location.search).toBe('?subject=history'))
    const grid = await screen.findByRole('region', { name: 'Discover' })
    await waitFor(() => expect(within(grid).getByRole('link', { name: /history book/ })).toBeInTheDocument())
    expect(screen.queryByRole('region', { name: 'Trending on Open Library' })).toBeNull()
    expect(asked.some((url) => url.searchParams.get('subject') === 'history')).toBe(true)

    // A chart replaces the subject.
    fireEvent.click(screen.getByRole('button', { name: 'Chart' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Douban Book Top 250' }))
    await waitFor(() => expect(router.state.location.search).toBe('?chart=douban-top250'))
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Discover' })).getByRole('link', { name: /中国历代政治得失/ }),
      ).toHaveAttribute('href', '/books/douban-1003479'),
    )
    expect(screen.getByText('From Douban Book')).toBeInTheDocument()

    // Trending books by period and language.
    fireEvent.click(screen.getByRole('button', { name: /^Chart/ }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Trending on Open Library' }))
    await waitFor(() => expect(router.state.location.search).toBe('?chart=trending'))
    fireEvent.click(screen.getByRole('button', { name: 'Language' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'French' }))
    fireEvent.click(screen.getByRole('button', { name: 'Period' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'This month' }))
    await waitFor(() => expect(router.state.location.search).toBe('?chart=trending&lang=fre&period=monthly'))
    await waitFor(() => expect(asked.some((url) => url.searchParams.get('period') === 'month')).toBe(true))
    const french = screen.getByRole('region', { name: 'Discover' })
    await waitFor(() => expect(within(french).getByRole('link', { name: /Les Misérables/ })).toBeInTheDocument())
    expect(within(french).getByRole('link', { name: /Dune/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Clear filters' }))
    await waitFor(() => expect(router.state.location.search).toBe(''))
    expect(await screen.findByRole('region', { name: 'Browse by subject' })).toBeInTheDocument()
  })

  it('takes Chinese readers by their first browser language', () => {
    expect(readsChinese(['zh-CN', 'en'])).toBe(true)
    expect(readsChinese(['zh-Hant-TW'])).toBe(true)
    expect(readsChinese(['en-US', 'zh-CN'])).toBe(false)
    expect(readsChinese(['not a tag!'])).toBe(false)
    expect(readsChinese([])).toBe(false)
  })
})
