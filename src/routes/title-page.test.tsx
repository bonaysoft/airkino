import type {
  AvailabilityDownload,
  LibraryStateItem,
  MediaDetails,
  MediaSearchItem,
  PlayableFile,
  TitleAvailability,
} from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { noAvailability, renderApp } from '@/test/render-app'

const DUNE = 693134

describe('title page', () => {
  it('plays a film in the library, in the chosen version [spec: title/play-from-library]', async () => {
    serveTitle(details(), {
      ...noAvailability(`tmdb:movie:${DUNE}`),
      state: 'available',
      files: [file('f-4k', '2160p', 'remux', 62_600_000_000), file('f-1080', '1080p', 'webdl', 6_550_000_000)],
    })
    const { router } = renderApp(`/movies/${DUNE}`, { role: 'user' })

    const play = await screen.findByRole('link', { name: 'Play' })
    expect(play).toHaveAttribute('href', `/watch/movie/${DUNE}?file=f-4k`)
    const chip = screen.getByRole('button', { name: /4K · REMUX/ })
    expect(chip).toHaveTextContent('2 versions')

    // Picking another version moves Play to it.
    fireEvent.click(chip)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /1080p · WEB-DL/ }))
    await waitFor(() => expect(play).toHaveAttribute('href', `/watch/movie/${DUNE}?file=f-1080`))

    fireEvent.click(play)
    await waitFor(() => expect(router.state.location.pathname).toBe(`/watch/movie/${DUNE}`))
    const video = await screen.findByLabelText('Dune: Part Two', { selector: 'video' })
    expect(video).toHaveAttribute('src', '/api/media-files/f-1080/stream')
  })

  it('plays a film while it downloads for the member who may watch it [spec: title/play-while-downloading]', async () => {
    serveTitle(details(), {
      ...noAvailability(`tmdb:movie:${DUNE}`),
      state: 'downloading',
      downloads: [download({ progress: 0.62, playable: true })],
    })
    server.use(
      http.get('/api/downloads/dl-1/files', () =>
        HttpResponse.json({
          items: [
            {
              fileIdx: 0,
              path: 'Dune/sample.mkv',
              sizeBytes: 10,
              links: { stream: '/api/downloads/dl-1/files/0/stream' },
            },
            {
              fileIdx: 1,
              path: 'Dune/Dune.mkv',
              sizeBytes: 9_000,
              links: { stream: '/api/downloads/dl-1/files/1/stream' },
            },
          ],
        }),
      ),
    )
    const first = renderApp(`/movies/${DUNE}`, { role: 'user' })
    const playNow = await screen.findByRole('link', { name: /^Play now · 62%/ })
    fireEvent.click(playNow)
    await waitFor(() => expect(first.router.state.location.pathname).toBe(`/watch/movie/${DUNE}`))
    const video = await screen.findByLabelText('Dune: Part Two', { selector: 'video' })
    expect(video).toHaveAttribute('src', '/api/downloads/dl-1/files/1/stream')
    first.unmount()

    // Someone else's download: it is arriving, and nothing offers to play it yet.
    serveTitle(details(), {
      ...noAvailability(`tmdb:movie:${DUNE}`),
      state: 'downloading',
      downloads: [download({ progress: 0.4, playable: false })],
    })
    renderApp(`/movies/${DUNE}`, { role: 'user' })
    expect(await screen.findByText('Arriving · 40%')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Play now/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Play' })).toBeNull()
  })

  it('waits for approval or a release, and offers Get it for a film nobody asked for [spec: title/waiting-and-get]', async () => {
    for (const [status, label] of [
      ['pending', 'Waiting for approval'],
      ['approved', 'Waiting for release'],
    ] as const) {
      serveTitle(details(), {
        ...noAvailability(`tmdb:movie:${DUNE}`),
        state: 'requested',
        requests: [{ id: 'r-1', status, seasonNumber: null, rejectionReason: null }],
      })
      const view = renderApp(`/movies/${DUNE}`, { role: 'user' })
      expect(await screen.findByText(label)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Play' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Get it' })).toBeNull()
      view.unmount()
    }

    const posted: unknown[] = []
    serveTitle(details(), noAvailability(`tmdb:movie:${DUNE}`))
    server.use(
      http.post('/api/requests', async ({ request }) => {
        posted.push(await request.json())
        return HttpResponse.json({ id: 'r-2' }, { status: 201 })
      }),
    )
    renderApp(`/movies/${DUNE}`, { role: 'user' })
    fireEvent.click(await screen.findByRole('button', { name: 'Get it' }))
    await waitFor(() => expect(posted).toEqual([{ mediaKey: `tmdb:movie:${DUNE}` }]))
  })

  it('switches the save mark through want to watch, watched and unsaved [spec: title/save-mark]', async () => {
    serveTitle(details(), noAvailability(`tmdb:movie:${DUNE}`))
    let state: LibraryStateItem | null = null
    const writes: string[] = []
    server.use(
      http.get('/api/library/states', () => HttpResponse.json({ items: state ? [state] : [] })),
      http.put('/api/library/items/:key', async ({ request }) => {
        const { status } = (await request.json()) as { status: 'saved' | 'watched' }
        writes.push(status)
        const now = '2026-12-02T00:00:00.000Z'
        state = {
          mediaKey: `tmdb:movie:${DUNE}`,
          id: DUNE,
          kind: 'movie',
          savedAt: now,
          watchedAt: status === 'watched' ? now : null,
          updatedAt: now,
        }
        return HttpResponse.json(state)
      }),
      http.delete('/api/library/items/:key', () => {
        writes.push('removed')
        state = null
        return HttpResponse.json({ mediaKey: `tmdb:movie:${DUNE}`, kind: 'movie' })
      }),
    )
    renderApp(`/movies/${DUNE}`, { role: 'user' })

    fireEvent.click(await screen.findByRole('button', { name: 'Save' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Want to watch' }))
    const want = await screen.findByRole('button', { name: 'Want to watch' })

    fireEvent.click(want)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Watched' }))
    const watched = await screen.findByRole('button', { name: 'Watched' })

    fireEvent.click(watched)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    expect(await screen.findByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(writes).toEqual(['saved', 'watched', 'removed'])
  })

  it('shows the logo art, the collection, the cast and the director’s other films [spec: title/rows]', async () => {
    serveTitle(
      details({
        logoUrl: 'https://image.tmdb.org/t/p/w500/logo.png',
        director: 'Denis Villeneuve',
        directorId: 137427,
        cast: [{ id: 1, name: 'Timothée Chalamet', role: 'Paul Atreides', portraitUrl: null }],
        collection: {
          id: 726871,
          name: 'Dune Collection',
          parts: [summary(438631, 'Dune', '2021'), summary(DUNE, 'Dune: Part Two', '2024')],
        },
        directorFilms: [summary(329865, 'Arrival', '2016')],
      }),
      noAvailability(`tmdb:movie:${DUNE}`),
    )
    renderApp(`/movies/${DUNE}`, { role: 'user' })

    const heading = await screen.findByRole('heading', { level: 1 })
    expect(within(heading).getByRole('img', { name: 'Dune: Part Two' })).toHaveAttribute(
      'src',
      'https://image.tmdb.org/t/p/w500/logo.png',
    )
    const collection = screen.getByRole('region', { name: 'Dune Collection · 2 films' })
    expect(
      within(collection)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/movies/438631', `/movies/${DUNE}`])
    expect(within(collection).getByText('Part 1 · 2021')).toBeInTheDocument()
    expect(within(collection).getByText('Part 2 · 2024 · This film')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Cast' })).getByText('Timothée Chalamet')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'More from Denis Villeneuve' })).getByText('Arrival'),
    ).toBeInTheDocument()
  })
})

function serveTitle(media: MediaDetails, availability: TitleAvailability) {
  server.use(
    http.get(`/api/catalog/movies/${media.id}`, () => HttpResponse.json(media)),
    http.get('/api/availability', () => HttpResponse.json({ items: [availability] })),
  )
}

function summary(id: number, title: string, releaseYear: string): MediaSearchItem {
  return {
    id,
    kind: 'movie',
    title,
    originalTitle: title,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear,
    rating: 8.2,
    genres: [],
  }
}

function details(overrides: Partial<MediaDetails> = {}): MediaDetails {
  return {
    ...summary(DUNE, 'Dune: Part Two', '2024'),
    aliases: [],
    englishTitle: 'Dune: Part Two',
    tagline: null,
    status: null,
    homepage: null,
    runtime: '2h 46m',
    language: 'en',
    country: null,
    director: null,
    directorId: null,
    writers: [],
    cast: [],
    watch: null,
    videos: [],
    images: [],
    logoUrl: null,
    collection: null,
    directorFilms: [],
    recommendations: [],
    similar: [],
    seasons: [],
    releaseInfo: null,
    ids: { tmdb: String(DUNE), imdb: null, tvdb: null },
    ...overrides,
  }
}

function file(id: string, resolution: string, source: string, sizeBytes: number): PlayableFile {
  return {
    id,
    fileName: `Dune.Part.Two.${resolution}.${source}.mkv`,
    sizeBytes,
    quality: { resolution, source },
    seasonNumber: null,
    episodeNumber: null,
    links: { stream: `/api/media-files/${id}/stream` },
  }
}

function download({ progress, playable }: { progress: number; playable: boolean }): AvailabilityDownload {
  return {
    id: 'dl-1',
    status: 'running',
    stage: 'downloading',
    downloadedBytes: 1,
    totalBytes: 2,
    progress,
    playable,
    links: playable ? { files: '/api/downloads/dl-1/files' } : null,
  }
}
