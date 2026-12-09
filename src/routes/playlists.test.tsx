import type { PlaylistDetails, PlaylistSummary, PlaylistVideoEntry } from '@shared/types/shelf'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { paged } from '@/test/paged'
import { pageOf } from '@/test/pages'
import { renderApp } from '@/test/render-app'

function summary(overrides: Partial<PlaylistSummary> & Pick<PlaylistSummary, 'id' | 'name'>): PlaylistSummary {
  return {
    media: 'video',
    videoCount: 0,
    audioCount: 0,
    covers: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function entry(
  entryId: string,
  tmdbId: number,
  title: string,
  overrides: Partial<PlaylistVideoEntry> = {},
): PlaylistVideoEntry {
  return {
    entryId,
    kind: 'movie',
    tmdbId,
    seasonNumber: null,
    episodeNumber: null,
    title,
    episodeTitle: null,
    releaseYear: '2010',
    overview: `${title} overview`,
    rating: 8.2,
    posterUrl: null,
    backdropUrl: `https://image.tmdb.org/t/p/w780/${tmdbId}.jpg`,
    durationSeconds: 2 * 3600,
    ...overrides,
  }
}

afterEach(() => sessionStorage.clear())

describe('Mine → Playlists', () => {
  it('lists playlists, filters them by kind and makes a new one [spec: playlists/list-and-create]', async () => {
    const created: unknown[] = []
    const asked: string[] = []
    const stored = [
      summary({
        id: 'pl-2',
        name: 'Commute',
        videoCount: 1,
        audioCount: 24,
        updatedAt: '2026-12-02T00:00:00.000Z',
      }),
      summary({
        id: 'pl-1',
        name: 'Weekend',
        videoCount: 6,
        covers: ['https://img/a.jpg', 'https://img/b.jpg'],
      }),
    ]
    server.use(
      http.get('/api/playlists', ({ request }) => {
        const query = new URL(request.url).searchParams
        const kind = query.get('kind')
        asked.push(`${kind} ${query.get('orderBy')} ${query.get('page')}`)
        const items = stored.filter((playlist) =>
          kind === 'music' ? playlist.audioCount > 0 : kind === 'video' ? playlist.audioCount === 0 : true,
        )
        return HttpResponse.json(pageOf(items))
      }),
      http.post('/api/playlists', async ({ request }) => {
        created.push(await request.json())
        return HttpResponse.json(
          { ...summary({ id: 'pl-new', name: 'Kids' }), entries: [], runtimeSeconds: null },
          {
            status: 201,
          },
        )
      }),
      http.get('/api/playlists/pl-new', () =>
        HttpResponse.json({ ...summary({ id: 'pl-new', name: 'Kids' }), entries: [], runtimeSeconds: null }),
      ),
    )
    const { router } = renderApp('/playlists', { role: 'user' })

    expect(await screen.findByRole('heading', { level: 1, name: 'Playlists' })).toBeInTheDocument()
    const rail = screen.getByRole('list', { name: 'Main navigation' })
    expect(within(rail).getByRole('link', { name: 'Playlists' })).toHaveAttribute('aria-current', 'page')

    const grid = screen.getByRole('region', { name: 'Playlists' })
    await within(grid).findByText('Weekend')
    expect(
      within(grid)
        .getAllByRole('link')
        .map((card) => card.textContent),
    ).toEqual(['Commute24 songs · 1 films', 'Weekend6 films'])
    expect(screen.getByRole('button', { name: 'All 2' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Music' }))
    await waitFor(() =>
      expect(
        within(grid)
          .getAllByRole('link')
          .map((card) => card.textContent),
      ).toEqual(['Commute24 songs · 1 films']),
    )
    expect(await screen.findByRole('button', { name: 'Music 1' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Films & Series' }))
    await waitFor(() =>
      expect(
        within(grid)
          .getAllByRole('link')
          .map((card) => card.textContent),
      ).toEqual(['Weekend6 films']),
    )

    expect(asked).toEqual(['all updatedAt desc 1', 'music updatedAt desc 1', 'video updatedAt desc 1'])
    expect(within(grid).queryByRole('button', { name: 'New playlist' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'New playlist' }))
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Kids' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/playlists/pl-new'))
    expect(created).toEqual([{ name: 'Kids', titles: [] }])
    expect(await screen.findByText(/This playlist is empty/)).toBeInTheDocument()
  })

  it('shows the empty message and keeps New playlist in the toolbar when there are no playlists', async () => {
    server.use(
      http.get('/api/playlists', () => HttpResponse.json(pageOf([]))),
      http.get('/api/library/music/collections', () => HttpResponse.json(paged({ items: [] }))),
    )
    renderApp('/playlists', { role: 'user' })
    expect(await screen.findByText(/No playlists yet/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Playlists' })).toBeNull()
    expect(screen.getByRole('button', { name: 'New playlist' })).toBeInTheDocument()
  })
})

describe('a playlist', () => {
  let playlist: PlaylistDetails
  const writes: Array<{ method: string; path: string; body?: unknown }> = []

  beforeEach(() => {
    writes.length = 0
    playlist = {
      ...summary({ id: 'pl-1', name: 'Weekend', videoCount: 3 }),
      durationSeconds: 6 * 3600 + 18 * 60,
      entries: [
        entry('e1', 550, 'Fight Club'),
        entry('e2', 27205, 'Inception'),
        entry('e3', 95396, 'Severance', {
          kind: 'episode',
          seasonNumber: 1,
          episodeNumber: 2,
          episodeTitle: 'Half Loop',
          releaseYear: null,
        }),
      ],
    }
    HTMLElement.prototype.setPointerCapture = vi.fn()
    server.use(
      http.get('/api/playlists/pl-1', () => HttpResponse.json(playlist)),
      http.get('/api/playlists', () => HttpResponse.json(pageOf([playlist]))),
      http.patch('/api/playlists/pl-1/entries/:entryId', async ({ request, params }) => {
        const body = (await request.json()) as { position: number }
        writes.push({ method: 'PATCH', path: String(params.entryId), body })
        const entries = playlist.entries.filter((item) => item.entryId !== params.entryId)
        entries.splice(
          body.position,
          0,
          playlist.entries.find((item) => item.entryId === params.entryId) as PlaylistVideoEntry,
        )
        playlist = { ...playlist, entries }
        return HttpResponse.json(playlist)
      }),
      http.delete('/api/playlists/pl-1/entries/:entryId', ({ params }) => {
        writes.push({ method: 'DELETE', path: String(params.entryId) })
        playlist = { ...playlist, entries: playlist.entries.filter((item) => item.entryId !== params.entryId) }
        return new HttpResponse(null, { status: 204 })
      }),
      http.delete('/api/playlists/pl-1', () => {
        writes.push({ method: 'DELETE', path: 'pl-1' })
        return new HttpResponse(null, { status: 204 })
      }),
      http.get('/api/catalog/:resource/:id', () => HttpResponse.json({ title: 'not found' }, { status: 404 })),
      http.get('/api/playback/movies/:id', () => HttpResponse.json({ title: 'not found' }, { status: 404 })),
    )
  })

  const titles = () =>
    within(screen.getByRole('region', { name: 'Weekend' }))
      .getAllByRole('listitem')
      .map((row) => row.querySelector('h3')?.textContent)

  it('plays all, shuffles, reorders and removes [spec: playlists/play-reorder-remove]', async () => {
    const { router } = renderApp('/playlists/pl-1', { role: 'user' })

    expect(await screen.findByRole('heading', { level: 1, name: 'Weekend' })).toBeInTheDocument()
    expect(screen.getByText('3 films · about 6 h 18 min')).toBeInTheDocument()
    expect(titles()).toEqual(['Fight Club2010', 'Inception2010', 'SeveranceS1 E2 · Half Loop'])

    fireEvent.keyDown(screen.getByRole('button', { name: 'Drag to reorder: Inception' }), { key: 'ArrowUp' })
    await waitFor(() => expect(titles()).toEqual(['Inception2010', 'Fight Club2010', 'SeveranceS1 E2 · Half Loop']))
    expect(writes).toEqual([{ method: 'PATCH', path: 'e2', body: { position: 0 } }])
    expect(await screen.findByText('Moved to position 1')).toBeInTheDocument()

    const handle = screen.getByRole('button', { name: 'Drag to reorder: Inception' })
    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientY: 0 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 400 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientY: 400 })
    await waitFor(() => expect(titles()).toEqual(['Fight Club2010', 'SeveranceS1 E2 · Half Loop', 'Inception2010']))
    expect(writes.at(-1)).toEqual({ method: 'PATCH', path: 'e2', body: { position: 2 } })

    fireEvent.click(screen.getByRole('button', { name: 'Remove from playlist: Fight Club' }))
    await waitFor(() => expect(titles()).toEqual(['SeveranceS1 E2 · Half Loop', 'Inception2010']))
    expect(writes.at(-1)).toEqual({ method: 'DELETE', path: 'e1' })

    fireEvent.click(screen.getByRole('button', { name: 'Play all' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/watch/tv/95396/1/2'))
    expect(router.state.location.search).toBe('?queue=pl-1')
    const queue = JSON.parse(sessionStorage.getItem('play-queue') ?? '{}') as { items: Array<{ path: string }> }
    expect(queue.items.map((item) => item.path)).toEqual(['/watch/tv/95396/1/2', '/watch/movie/27205'])
  })

  it('shuffles the entries into a random order', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const { router } = renderApp('/playlists/pl-1', { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Shuffle' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/watch/movie/27205'))
    const queue = JSON.parse(sessionStorage.getItem('play-queue') ?? '{}') as { items: Array<{ path: string }> }
    expect(queue.items.map((item) => item.path)).toEqual([
      '/watch/movie/27205',
      '/watch/tv/95396/1/2',
      '/watch/movie/550',
    ])
    vi.restoreAllMocks()
  })

  it('deletes the playlist after asking', async () => {
    const { router } = renderApp('/playlists/pl-1', { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'More' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete playlist' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete playlist' })
    expect(dialog).toHaveTextContent('Delete “Weekend”? It is deleted in Jellyfin clients too.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/playlists'))
    expect(writes).toEqual([{ method: 'DELETE', path: 'pl-1' }])
  })

  it('says when a playlist is not there', async () => {
    server.use(
      http.get('/api/playlists/gone', () => HttpResponse.json({ title: 'Playlist not found.' }, { status: 404 })),
    )
    renderApp('/playlists/gone', { role: 'user' })
    expect(await screen.findByText('This playlist was not found.')).toBeInTheDocument()
  })
})
