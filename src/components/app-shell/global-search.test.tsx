import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const TRIGGER = /Search movies, series, music, books/

beforeEach(() => {
  window.localStorage.clear()
  server.use(
    http.get('/api/downloads', ({ request }) => {
      const pageSize = Number(new URL(request.url).searchParams.get('pageSize') ?? 20)
      return HttpResponse.json({ items: [], pagination: { page: 1, pageSize, totalItems: 0, totalPages: 0 } })
    }),
    http.get('/api/library/items', () =>
      HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 24, totalItems: 0, totalPages: 0 } }),
    ),
  )
})

describe('global search palette', () => {
  it('opens from the top-bar button, Cmd/Ctrl+K and slash on first-level pages, and Escape closes it [spec: search/open-palette]', async () => {
    for (const [path, heading] of [
      ['/downloads', 'Downloads'],
      ['/books/saved', 'Books'],
    ] as const) {
      const view = renderApp(path)
      await screen.findByRole('heading', { level: 1, name: heading })

      fireEvent.click(visibleTrigger())
      expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument()
      fireEvent.keyDown(searchInput(), { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull())

      for (const shortcut of [{ key: 'k', metaKey: true }, { key: 'k', ctrlKey: true }, { key: '/' }]) {
        fireEvent.keyDown(document.body, shortcut)
        expect(await screen.findByRole('dialog', { name: 'Search' })).toBeInTheDocument()
        fireEvent.keyDown(searchInput(), { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull())
      }
      view.unmount()
    }
  })

  it('only exposes Novels when DaoSearch is enabled [spec: novels/visibility]', async () => {
    serveCatalog({ media: [], people: [], music: [], books: [] })
    let enabled = false
    const config = vi.fn(() => HttpResponse.json({ novelsEnabled: enabled }))
    server.use(http.get('/api/config', config))
    const { queryClient } = renderApp('/downloads')
    await waitFor(() => expect(config).toHaveBeenCalled())
    expect(screen.queryByRole('link', { name: 'Novels' })).not.toBeInTheDocument()
    await openPalette()
    expect(screen.queryByRole('button', { name: /^Novels/ })).not.toBeInTheDocument()
    fireEvent.keyDown(searchInput(), { key: 'Escape' })
    enabled = true
    await queryClient.invalidateQueries({ queryKey: ['app-config'] })
    expect(await screen.findByRole('link', { name: 'Novels' })).toHaveAttribute('href', '/novels/discover')
    await openPalette()
    expect(await screen.findByRole('button', { name: /^Novels/ })).toBeInTheDocument()
  })

  it('groups results by kind with counts and narrows to one scope [spec: search/grouped-results, novels/search-palette]', async () => {
    serveCatalog({
      media: [1, 2, 3, 4, 5].map((id) => movie(id, `Dune ${id}`)),
      people: [person(137427, 'Denis Villeneuve')],
      music: [album('mbid-1', 'Dune Soundtrack'), album('mbid-2', 'Dune Remixes')],
      books: [book('OL1W', 'Dune')],
      novels: [novel('1010868264', 'Dune Novel')],
    })
    server.use(http.get('/api/config', () => HttpResponse.json({ novelsEnabled: true })))
    const { router } = renderApp('/downloads')
    await openPalette()

    fireEvent.change(searchInput(), { target: { value: 'dune' } })
    const list = await screen.findByRole('listbox')
    await within(list).findByText('Dune Soundtrack')
    await within(list).findByText('Dune Novel')

    expect(groupTitles(list)).toEqual(['Film & TV', 'People', 'Music', 'Books', 'Novels'])
    expect(optionTitles(list)).toEqual([
      'Dune 1',
      'Dune 2',
      'Dune 3',
      'Dune 4',
      'Denis Villeneuve',
      'Dune Soundtrack',
      'Dune Remixes',
      'Dune',
      'Dune Novel',
    ])
    expect(scopeCounts()).toEqual({
      All: '10',
      'Film & TV': '5',
      People: '1',
      Music: '2',
      Artists: '0',
      Songs: '0',
      Books: '1',
      Novels: '1',
    })

    fireEvent.click(screen.getByRole('button', { name: 'View all 5' }))
    expect(optionTitles(list)).toEqual(['Dune 1', 'Dune 2', 'Dune 3', 'Dune 4', 'Dune 5'])
    expect(screen.getByRole('button', { name: /^Film & TV/ })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.keyDown(searchInput(), { key: 'Tab' })
    expect(screen.getByRole('button', { name: /^People/ })).toHaveAttribute('aria-pressed', 'true')
    expect(optionTitles(list)).toEqual(['Denis Villeneuve'])
    fireEvent.keyDown(searchInput(), { key: 'Tab' })
    expect(screen.getByRole('button', { name: /^Music/ })).toHaveAttribute('aria-pressed', 'true')
    expect(optionTitles(list)).toEqual(['Dune Soundtrack', 'Dune Remixes'])

    fireEvent.click(screen.getByRole('button', { name: /^Books/ }))
    expect(optionTitles(list)).toEqual(['Dune'])

    fireEvent.click(screen.getByRole('button', { name: /^Novels/ }))
    expect(optionTitles(list)).toEqual(['Dune Novel'])
    fireEvent.click(within(list).getByText('Dune Novel'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/novels/qidian-1010868264'))
  })

  it('opens the selected result and jumps to a page from the keyboard [spec: search/open-result]', async () => {
    serveCatalog({
      media: [movie(1, 'Dune'), movie(2, 'Dune: Part Two')],
      music: [],
      books: [book('OL1W', 'Downloads for Dummies')],
    })
    const { router } = renderApp('/downloads')
    await openPalette()

    fireEvent.change(searchInput(), { target: { value: 'dune' } })
    await screen.findByText('Dune: Part Two')
    await waitFor(() => expect(selectedOption()).toHaveTextContent('Dune'))
    fireEvent.keyDown(searchInput(), { key: 'ArrowDown' })
    expect(selectedOption()).toHaveTextContent('Dune: Part Two')
    fireEvent.keyDown(searchInput(), { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/movies/2'))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull())

    await act(() => router.navigate('/books/saved'))
    await openPalette()
    fireEvent.change(searchInput(), { target: { value: 'Downloads' } })
    await screen.findByText('Downloads for Dummies')
    expect(groupTitles(screen.getByRole('listbox'))[0]).toBe('Pages')
    await waitFor(() => expect(selectedOption()).toHaveTextContent('Downloads'))
    fireEvent.keyDown(searchInput(), { key: 'Enter' })
    // The Downloads page of the rail is the administrators' download nodes and tasks.
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/downloaders'))
  })

  it('marks each film and series as in the library or not [spec: search/library-state]', async () => {
    serveCatalog({
      media: [movie(1, 'Dune'), movie(2, 'Dune: Part Two')],
      music: [],
      books: [],
      held: ['tmdb:movie:2'],
    })
    renderApp('/downloads')
    await openPalette()
    fireEvent.change(searchInput(), { target: { value: 'dune' } })
    const list = await screen.findByRole('listbox')
    await waitFor(() => expect(within(list).getAllByRole('option')[1]).toHaveTextContent('Dune: Part Two'))
    await waitFor(() => expect(within(list).getAllByRole('option')[1]).toHaveTextContent(/In library$/))
    expect(within(list).getAllByRole('option')[0]).toHaveTextContent(/Not in library$/)
  })

  it('opens a person from the keyboard [spec: search/open-person]', async () => {
    serveCatalog({ media: [], people: [person(137427, 'Denis Villeneuve')], music: [], books: [] })
    const { router } = renderApp('/downloads')
    await openPalette()
    fireEvent.change(searchInput(), { target: { value: 'villeneuve' } })
    const option = await screen.findByRole('option', { name: /Denis Villeneuve/ })
    expect(option).toHaveTextContent('Director · Dune / Arrival')
    await waitFor(() => expect(selectedOption()).toHaveTextContent('Denis Villeneuve'))
    fireEvent.keyDown(searchInput(), { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/people/137427'))
  })

  it('lists recent searches before typing and searches again when one is chosen [spec: search/recent]', async () => {
    serveCatalog({ media: [movie(7, 'Arrival')], music: [], books: [] })
    const { router } = renderApp('/downloads')
    await openPalette()
    expect(screen.queryByText('Recent searches')).toBeNull()
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /Downloads/ })).toBeInTheDocument()

    fireEvent.change(searchInput(), { target: { value: 'arrival' } })
    await screen.findByText('Arrival')
    await waitFor(() => expect(selectedOption()).toHaveTextContent('Arrival'))
    fireEvent.keyDown(searchInput(), { key: 'Enter' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/movies/7'))

    await act(() => router.navigate('/downloads'))
    await openPalette()
    expect(searchInput()).toHaveValue('')
    expect(screen.getByText('Recent searches')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /arrival/ }))
    expect(searchInput()).toHaveValue('arrival')
    expect(await screen.findByRole('option', { name: /Arrival/ })).toBeInTheDocument()

    // Typing leaves the recent list at once, before results arrive, so Enter cannot pick a stale row.
    fireEvent.change(searchInput(), { target: { value: 'arr' } })
    expect(screen.queryByText('Recent searches')).toBeNull()
  })
})

async function openPalette() {
  await screen.findByRole('heading', { level: 1 })
  fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
  await screen.findByRole('dialog', { name: 'Search' })
}

function visibleTrigger() {
  // The phone and desktop triggers are both rendered; jsdom applies no media queries.
  return screen.getAllByRole('button', { name: TRIGGER })[0]
}

function searchInput() {
  return within(screen.getByRole('dialog', { name: 'Search' })).getByRole('combobox')
}

function selectedOption() {
  return screen.getAllByRole('option').find((option) => option.getAttribute('aria-selected') === 'true')
}

function optionTitles(list: HTMLElement) {
  return within(list)
    .getAllByRole('option')
    .map((option) => option.querySelector('.font-semibold')?.textContent)
}

function groupTitles(list: HTMLElement) {
  // Each group starts with its heading, whose first node is the group name.
  return [...list.querySelectorAll('[data-slot="command-group"]')].map(
    (group) => group.querySelector('[cmdk-group-items] > div')?.firstChild?.textContent,
  )
}

function scopeCounts() {
  const scopes = screen.getByRole('group', { name: 'Search scope' })
  return Object.fromEntries(
    within(scopes)
      .getAllByRole('button')
      .map((button) => [button.firstChild?.textContent, button.lastChild?.textContent]),
  )
}

function serveCatalog(results: {
  media: unknown[]
  people?: unknown[]
  music: unknown[]
  artists?: unknown[]
  songs?: unknown[]
  books: unknown[]
  novels?: unknown[]
  /** Media keys the library holds. */
  held?: string[]
}) {
  const page = (items: unknown[]) => ({
    items,
    pagination: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
  })
  server.use(
    http.get('/api/catalog/items', () => HttpResponse.json({ items: results.media })),
    http.get('/api/catalog/people', () => HttpResponse.json({ items: results.people ?? [] })),
    http.get('/api/availability', ({ request }) => {
      const keys = new URL(request.url).searchParams.get('mediaKeys')?.split(',') ?? []
      return HttpResponse.json({
        items: keys.map((mediaKey) => ({
          mediaKey,
          kind: 'movie',
          state: results.held?.includes(mediaKey) ? 'available' : 'none',
          versions: [],
          seasons: [],
          downloads: [],
          requests: [],
        })),
      })
    }),
    http.get('/api/catalog/albums', () => HttpResponse.json(page(results.music))),
    http.get('/api/catalog/artists', () => HttpResponse.json({ items: results.artists ?? [] })),
    http.get('/api/catalog/songs', () => HttpResponse.json({ items: results.songs ?? [] })),
    http.get('/api/catalog/books', () => HttpResponse.json(page(results.books))),
    http.get('/api/catalog/novels', () => HttpResponse.json({ items: results.novels ?? [] })),
    // Detail pages are not under test here; they show their own error state.
    http.get('/api/catalog/movies/:id', () => HttpResponse.json({ title: 'Not Found', status: 404 }, { status: 404 })),
  )
}

function movie(id: number, title: string) {
  return {
    id,
    kind: 'movie',
    title,
    originalTitle: title,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: '2021',
    rating: 8,
    genres: [],
  }
}

function person(id: number, name: string) {
  return { id, name, knownForDepartment: 'Directing', portraitUrl: null, knownFor: ['Dune', 'Arrival', 'Sicario'] }
}

function album(mbid: string, title: string) {
  return {
    mediaKey: `musicbrainz:release-group:${mbid}`,
    provider: 'musicbrainz',
    resourceType: 'release-group',
    mbid,
    releaseGroupMbid: mbid,
    title,
    artist: 'Hans Zimmer',
    artists: [],
    firstReleaseDate: null,
    releaseYear: '2021',
    releaseDate: null,
    country: null,
    primaryType: 'Album',
    secondaryTypes: [],
    disambiguation: null,
    coverArt: { frontUrl: null, frontThumbnailUrl: null, backUrl: null, backThumbnailUrl: null },
  }
}

function book(id: string, title: string) {
  return {
    mediaKey: `openlibrary:work:${id}`,
    title,
    authors: ['Frank Herbert'],
    languages: [],
    firstPublishYear: 1965,
    coverUrl: null,
    isbnCandidates: [],
    editionKeys: [],
    aliases: [],
  }
}

function novel(id: string, title: string) {
  return {
    mediaKey: `qidian:novel:${id}`,
    platform: 'qidian',
    id,
    title,
    author: 'Frank Herbert',
    coverUrl: null,
    synopsis: '',
    tags: [],
    status: 'finished',
    words: 1000,
    url: `https://www.qidian.com/book/${id}/`,
  }
}
