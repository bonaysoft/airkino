import type { BookDetails, BookProgress, LibraryBook, LibraryBookDetails, LibraryBookFile } from '@shared/types'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const KEY = 'openlibrary:work:OL17267881W'
const path = `/books/${encodeURIComponent(KEY)}`

/** foliate-js, as far as the reader drives it: it opens at the place it is given and reports page turns. */
const foliate = vi.hoisted(() => ({
  opened: [] as Array<string | null | undefined>,
  /** A saved place foliate-js cannot find in the file. */
  missing: null as string | null,
  view: null as HTMLElement | null,
  goRight: vi.fn(async () => undefined),
  goTo: vi.fn(async (_target: string | number) => undefined),
  goToFraction: vi.fn(async (_fraction: number) => undefined),
  styles: [] as string[],
  attributes: new Map<string, string>(),
}))
vi.mock('foliate-js/view.js', () => {
  class FakeView extends HTMLElement {
    renderer = Object.assign(document.createElement('div'), {
      setStyles: (styles: string) => foliate.styles.push(styles),
      setAttribute: (name: string, value: string) => foliate.attributes.set(name, value),
    })
    async open() {
      foliate.view = this
    }
    resolveNavigation(target: string) {
      return target === foliate.missing ? undefined : { index: 0 }
    }
    async init({ lastLocation }: { lastLocation?: string | null }) {
      foliate.opened.push(lastLocation)
    }
    getSectionFractions() {
      return [0, 0.5]
    }
    async *search({ query }: { query: string }) {
      yield { progress: 0.5 }
      yield {
        label: 'Chapter 17 ',
        subitems: [{ cfi: 'epubcfi(/6/16!/4/8:3)', excerpt: { pre: 'the ', match: query, post: ' answers' } }],
      }
      yield 'done'
    }
    clearSearch() {}
    goTo = foliate.goTo
    goToFraction = foliate.goToFraction
    goRight = foliate.goRight
    goLeft = vi.fn(async () => undefined)
    close() {}
  }
  if (!customElements.get('foliate-view')) customElements.define('foliate-view', FakeView)
  return {
    makeBook: async () => ({
      transformTarget: new EventTarget(),
      toc: [
        { label: 'Part One', href: 'p1.xhtml', subitems: [{ label: 'Chapter 17 ', href: 'ch17.xhtml' }] },
        { label: 'Part Two', href: 'p2.xhtml' },
      ],
    }),
  }
})
vi.mock('foliate-js/footnotes.js', () => ({
  FootnoteHandler: class extends EventTarget {
    handle() {}
  },
}))

function catalogBook(): BookDetails & { links: Record<string, string> } {
  return {
    mediaKey: KEY,
    title: 'The Three-Body Problem',
    authors: ['Liu Cixin'],
    languages: ['eng'],
    firstPublishYear: 2008,
    coverUrl: 'https://covers.test/tbp.jpg',
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
    description: 'An alien civilisation answers.',
    subjects: ['Science fiction'],
    covers: [],
    workKey: KEY,
    editionKey: null,
    editions: [],
    links: {},
  }
}

function file(id: string, overrides: Partial<LibraryBookFile>): LibraryBookFile {
  return {
    id,
    format: 'ebook',
    fileFormat: 'epub',
    partNumber: null,
    title: 'The Three-Body Problem',
    fileName: 'The Three-Body Problem.epub',
    sizeBytes: 2_200_000,
    contentUrl: `https://airkino.test/api/book-library/files/${id}/content`,
    downloadUrl: `https://airkino.test/api/book-library/files/${id}/content?download=1`,
    ...overrides,
  }
}

const EPUB = '11111111-1111-4111-8111-111111111111'
const PART1 = '22222222-2222-4222-8222-222222222222'
const PART2 = '33333333-3333-4333-8333-333333333333'

function heldBook(progress: BookProgress[], formats: LibraryBook['formats'] = ['ebook', 'audiobook']): LibraryBook {
  return {
    mediaKey: KEY,
    title: 'The Three-Body Problem',
    authors: ['Liu Cixin'],
    firstPublishYear: 2008,
    coverUrl: 'https://covers.test/tbp.jpg',
    subjects: ['Science fiction'],
    formats,
    progress,
    addedAt: '2026-12-01T00:00:00.000Z',
  }
}

const reading: BookProgress = {
  format: 'ebook',
  fileId: EPUB,
  location: 'epubcfi(/6/14!/4/2:0)',
  fraction: 0.42,
  chapter: 'Chapter 17',
  updatedAt: '2026-12-02T00:00:00.000Z',
}
const listening: BookProgress = {
  format: 'audiobook',
  fileId: PART2,
  location: '760',
  fraction: 0.75,
  chapter: 'Three Body',
  updatedAt: '2026-12-01T00:00:00.000Z',
}

/** The drive holds the book as an EPUB and a two-part MP3 audiobook; saves are recorded. */
function serveBook(progress: BookProgress[] = [reading, listening]) {
  const saves: Array<{ format: string; body: Record<string, unknown> }> = []
  const details = (): LibraryBookDetails => ({
    book: heldBook(progress),
    files: [
      file(EPUB, {}),
      file(PART1, {
        format: 'audiobook',
        fileFormat: 'mp3',
        partNumber: 1,
        title: 'The Madness Years',
        fileName: '01.mp3',
        sizeBytes: 200_000_000,
      }),
      file(PART2, {
        format: 'audiobook',
        fileFormat: 'mp3',
        partNumber: 2,
        title: 'Three Body',
        fileName: '02.mp3',
        sizeBytes: 212_000_000,
      }),
    ],
  })
  server.use(
    http.get('/api/catalog/books/:key', () => HttpResponse.json(catalogBook())),
    http.get('/api/catalog/books', () => HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 12 } })),
    http.get('/api/book-library/books', () => HttpResponse.json({ items: [details().book] })),
    http.get('/api/book-library/books/:key', () => HttpResponse.json(details())),
    http.put('/api/book-library/books/:key/progress/:format', async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>
      saves.push({ format: String(params.format), body })
      return HttpResponse.json({
        format: params.format,
        ...body,
        chapter: body.chapter ?? null,
        updatedAt: '2026-12-02T01:00:00.000Z',
      })
    }),
    http.get('/api/requests', () =>
      HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 20, totalItems: 0 } }),
    ),
    http.get(/\/api\/book-library\/files\/.*\/content/, () => new HttpResponse(new ArrayBuffer(8))),
  )
  return { saves }
}

const played: string[] = []

beforeEach(() => {
  played.length = 0
  foliate.opened.length = 0
  foliate.missing = null
  foliate.view = null
  foliate.styles.length = 0
  foliate.attributes.clear()
  foliate.goTo.mockClear()
  foliate.goToFraction.mockClear()
  window.localStorage.removeItem('airkino.reader')
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    played.push(this.src)
    this.dispatchEvent(new Event('play'))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'))
  })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('books', () => {
  it('switches between the ebook and the audiobook on the book page, each with its own place [spec: books/two-formats]', async () => {
    serveBook()
    renderApp(path, { role: 'user' })
    await screen.findByRole('heading', { level: 1, name: 'The Three-Body Problem' })
    const formats = screen.getByRole('group', { name: 'Format' })
    expect(within(formats).getByRole('button', { name: 'Ebook' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('Read 42% · Chapter 17')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue reading' })).toBeInTheDocument()
    expect(screen.getByText(/2008 · Science fiction · EPUB · 2\.1 MB/)).toBeInTheDocument()

    fireEvent.click(within(formats).getByRole('button', { name: 'Audiobook' }))
    expect(await screen.findByText('Listened 75% · Three Body')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue listening' })).toBeInTheDocument()
    const chapters = screen.getByRole('region', { name: 'Chapters' })
    expect(
      within(chapters)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual(['1The Madness Years', 'Three Body'])
    expect(within(chapters).getByRole('button', { current: true })).toHaveTextContent('Three Body')
  })

  it("lists the author's other works under the book, marking the ones the drive holds", async () => {
    serveBook()
    const authors: Array<string | null> = []
    const work = (id: string, title: string, year: number) => ({
      mediaKey: `openlibrary:work:${id}`,
      title,
      authors: ['Liu Cixin'],
      languages: ['eng'],
      firstPublishYear: year,
      coverUrl: null,
      isbnCandidates: [],
      editionKeys: [],
      aliases: [],
    })
    server.use(
      http.get('/api/catalog/books', ({ request }) => {
        authors.push(new URL(request.url).searchParams.get('author'))
        return HttpResponse.json({
          items: [
            work('OL17267881W', 'The Three-Body Problem', 2008),
            work('OL1W', 'The Dark Forest', 2008),
            work('OL2W', 'Ball Lightning', 2004),
          ],
          pagination: { page: 1, pageSize: 12, totalItems: 3 },
        })
      }),
      http.get('/api/book-library/books', () =>
        HttpResponse.json({ items: [heldBook([]), { ...heldBook([]), mediaKey: 'openlibrary:work:OL1W' }] }),
      ),
    )
    renderApp(path, { role: 'user' })
    const more = await screen.findByRole('region', { name: 'More by Liu Cixin' })
    expect(authors).toContain('Liu Cixin')
    const posters = await within(more).findAllByRole('link')
    // The book itself is left out; a held work says so, the others show their year.
    expect(posters.map((poster) => poster.textContent)).toEqual([
      'The Dark ForestLiu CixinIn library',
      'Ball LightningLiu Cixin2004',
    ])
  })

  it('reads the ebook in the browser from where the member stopped, and keeps the new place [spec: books/read-in-browser]', async () => {
    const { saves } = serveBook()
    const { router } = renderApp(path, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Continue reading' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`${path}/read`))
    await waitFor(() => expect(foliate.opened).toEqual(['epubcfi(/6/14!/4/2:0)']))

    await act(async () => {
      foliate.view?.dispatchEvent(
        new CustomEvent('relocate', {
          detail: {
            cfi: 'epubcfi(/6/16!/4/2:0)',
            fraction: 0.42,
            tocItem: { label: 'Chapter 17 ', href: 'ch17.xhtml' },
          },
        }),
      )
    })
    expect(await screen.findByTestId('reader-percent')).toHaveTextContent('42%')
    await waitFor(() => expect(saves).toHaveLength(1), { timeout: 3_000 })
    expect(saves[0]).toEqual({
      format: 'ebook',
      body: { fileId: EPUB, location: 'epubcfi(/6/16!/4/2:0)', fraction: 0.42, chapter: 'Chapter 17' },
    })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(foliate.goRight).toHaveBeenCalled()
  })

  it('opens the ebook at its start when the saved place is no longer in the file [spec: books/read-in-browser]', async () => {
    serveBook()
    foliate.missing = 'epubcfi(/6/14!/4/2:0)'
    renderApp(`${path}/read`, { role: 'user' })
    await waitFor(() => expect(foliate.opened).toEqual([null]))
    expect(screen.queryByText('This book could not open. You can download it instead.')).not.toBeInTheDocument()
  })

  it('goes to a chapter from the contents, to a match of a search, and anywhere by the progress bar [spec: books/reader-navigation]', async () => {
    serveBook()
    renderApp(`${path}/read`, { role: 'user' })
    await waitFor(() => expect(foliate.opened).toHaveLength(1))

    fireEvent.click(await screen.findByRole('button', { name: 'Contents' }))
    const contents = await screen.findByRole('navigation', { name: 'Contents' })
    expect(
      within(contents)
        .getAllByRole('button')
        .map((item) => item.textContent),
    ).toEqual(['Part One', 'Chapter 17', 'Part Two'])
    fireEvent.click(within(contents).getByRole('button', { name: 'Chapter 17' }))
    expect(foliate.goTo).toHaveBeenCalledWith('ch17.xhtml')
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Contents' })).not.toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Search in book' }))
    const search = await screen.findByRole('searchbox', { name: 'Search in book' })
    fireEvent.change(search, { target: { value: 'Trisolaris' } })
    fireEvent.submit(search)
    expect(await screen.findByText('1 match')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /the Trisolaris answers/ }))
    expect(foliate.goTo).toHaveBeenCalledWith('epubcfi(/6/16!/4/8:3)')

    fireEvent.change(screen.getByRole('slider', { name: 'Reading progress' }), { target: { value: '0.75' } })
    expect(foliate.goToFraction).toHaveBeenCalledWith(0.75)
  })

  it('remembers the reading settings on this device and lays the book out with them [spec: books/reading-settings]', async () => {
    serveBook()
    const first = renderApp(`${path}/read`, { role: 'user' })
    await waitFor(() => expect(foliate.opened).toHaveLength(1))
    expect(foliate.attributes.get('flow')).toBe('paginated')

    fireEvent.click(screen.getByRole('button', { name: 'Reading settings' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Larger text' }))
    expect(screen.getByTestId('reader-text-size')).toHaveTextContent('115%')
    fireEvent.click(screen.getByRole('button', { name: 'Loose' }))
    fireEvent.click(screen.getByRole('button', { name: 'Serif' }))
    fireEvent.click(screen.getByRole('button', { name: 'Scroll' }))
    await waitFor(() => expect(foliate.attributes.get('flow')).toBe('scrolled'))
    const styles = foliate.styles.at(-1) ?? ''
    expect(styles).toContain('font-size: 115%')
    expect(styles).toContain('line-height: 1.9')
    expect(styles).toContain('Georgia, serif')
    first.unmount()

    // The next book opens with the same settings.
    foliate.opened.length = 0
    foliate.attributes.clear()
    renderApp(`${path}/read`, { role: 'user' })
    await waitFor(() => expect(foliate.opened).toHaveLength(1))
    expect(foliate.attributes.get('flow')).toBe('scrolled')
    expect(foliate.styles.at(-1)).toContain('font-size: 115%')
  })

  it('offers the ebook as a download and the browser reader as the default', async () => {
    serveBook()
    renderApp(path, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'More ways to read' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: /Read in the browser/ })).toHaveTextContent('Default')
    expect(within(menu).getByRole('menuitem', { name: /Download EPUB/ })).toHaveTextContent('2.1 MB')
  })

  it('listens to the audiobook by chapter in the mini player, with speed and a sleep timer [spec: books/listen]', async () => {
    const { saves } = serveBook()
    renderApp(`${path}?f=audio`, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Continue listening' }))
    const bar = await screen.findByRole('region', { name: 'Now listening' })
    // While it plays, the primary action still reads as listening on, not as a state.
    expect(screen.getByRole('button', { name: 'Continue listening' })).toBeInTheDocument()
    // It resumes the part the member stopped in.
    await waitFor(() => expect(played.at(-1)).toContain(`/files/${PART2}/content`))
    expect(within(bar).getByText('Three Body')).toBeInTheDocument()
    expect(within(bar).getByText(/Chapter 2 of 2/)).toBeInTheDocument()

    // A chapter plays from its row.
    const chapters = screen.getByRole('region', { name: 'Chapters' })
    fireEvent.click(within(chapters).getByRole('button', { name: /The Madness Years/ }))
    await waitFor(() => expect(played.at(-1)).toContain(`/files/${PART1}/content`))
    expect(within(bar).getByText('The Madness Years')).toBeInTheDocument()

    // Speed.
    fireEvent.click(within(bar).getByRole('button', { name: 'Playback speed' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '1.5×' }))
    const audio = screen.getByTestId('music-audio') as HTMLAudioElement
    expect(audio.playbackRate).toBe(1.5)
    expect(within(bar).getByRole('button', { name: 'Playback speed' })).toHaveTextContent('1.5×')

    // Sleep timer: it pauses when the time is up.
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fireEvent.click(within(bar).getByRole('button', { name: 'Sleep timer' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: '15 minutes' }))
    expect(within(bar).getByRole('button', { name: 'Stops in 15 min' })).toBeInTheDocument()
    const pause = vi.mocked(HTMLMediaElement.prototype.pause)
    pause.mockClear()
    await act(async () => {
      vi.advanceTimersByTime(15 * 60_000)
    })
    expect(pause).toHaveBeenCalled()
    expect(within(bar).getByRole('button', { name: 'Sleep timer' })).toBeInTheDocument()
    // Stopping saves the place in the audiobook.
    await waitFor(() => expect(saves.some((save) => save.format === 'audiobook')).toBe(true))
    expect(saves.find((save) => save.format === 'audiobook')?.body).toMatchObject({
      fileId: PART1,
      chapter: 'The Madness Years',
    })
  })

  it('pauses at the end of the chapter when the timer is set to it', async () => {
    serveBook([])
    renderApp(`${path}?f=audio`, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Start listening' }))
    const bar = await screen.findByRole('region', { name: 'Now listening' })
    await waitFor(() => expect(played.at(-1)).toContain(`/files/${PART1}/content`))
    // Once it has started, the action continues it.
    expect(screen.getByRole('button', { name: 'Continue listening' })).toBeInTheDocument()
    fireEvent.click(within(bar).getByRole('button', { name: 'Sleep timer' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'End of chapter' }))
    const pause = vi.mocked(HTMLMediaElement.prototype.pause)
    pause.mockClear()
    // The first part ends; the next chapter starts and the timer pauses it.
    const audio = screen.getByTestId('music-audio') as HTMLAudioElement
    await act(async () => {
      audio.dispatchEvent(new Event('ended'))
    })
    await waitFor(() => expect(pause).toHaveBeenCalled())
    expect(within(bar).getByRole('button', { name: 'Sleep timer' })).toBeInTheDocument()
  })

  it('gets the audiobook of a book the drive holds only as an ebook [spec: books/get-audiobook]', async () => {
    const asked: Array<Record<string, unknown>> = []
    server.use(
      http.get('/api/catalog/books/:key', () => HttpResponse.json(catalogBook())),
      http.get('/api/catalog/books', () => HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 12 } })),
      http.get('/api/book-library/books/:key', () =>
        HttpResponse.json({ book: heldBook([], ['ebook']), files: [file(EPUB, {})] } satisfies LibraryBookDetails),
      ),
      http.get('/api/requests', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 20, totalItems: 0 } }),
      ),
      http.post('/api/requests', async ({ request }) => {
        asked.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({ id: 'r1' }, { status: 201 })
      }),
    )
    renderApp(`${path}?f=audio`, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Get the audiobook' }))
    await waitFor(() => expect(asked).toEqual([{ mediaKey: KEY, bookFormat: 'audiobook' }]))
  })

  it("lists the library with each book's formats and place, and filters by format [spec: books/library]", async () => {
    serveBook()
    const { router } = renderApp('/books', { role: 'user' })
    const grid = await screen.findByRole('region', { name: 'Library' })
    expect(within(grid).getByText('Ebook · Audiobook · Read 42%')).toBeInTheDocument()
    expect(screen.getByText('1 book')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Audiobook/ }))
    await waitFor(() => expect(router.state.location.search).toBe('?format=audiobook'))
    expect(
      within(screen.getByRole('region', { name: 'Library' })).getByText('Ebook · Audiobook · Listened 75%'),
    ).toBeInTheDocument()
    expect(within(grid).queryByRole('link', { name: /Three-Body/ })).not.toBeNull()
  })

  it('redirects to Discover when the books library is empty [spec: books/empty-library-discover]', async () => {
    server.use(
      http.get('/api/book-library/books', () => HttpResponse.json({ items: [] })),
      http.get('/api/catalog/books', () => HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 24 } })),
    )
    const { router } = renderApp('/books', { role: 'user' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/books/discover'))
  })
})
