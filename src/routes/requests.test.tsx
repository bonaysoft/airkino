import type { RequestSummary } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

type Role = 'admin' | 'user'

/** An in-memory requests API with the server's visibility and state rules. */
function serveRequests(initial: RequestSummary[]) {
  const store = initial.map((item) => structuredClone(item))
  const writes: Array<{ method: string; path: string; body: unknown }> = []
  const viewer = { id: 'user-1', role: 'user' as Role }
  server.use(
    http.get('/api/requests', ({ request }) => {
      const url = new URL(request.url)
      const status = url.searchParams.get('status')
      const requestedBy = url.searchParams.get('requestedByUserId')
      const pageSize = Number(url.searchParams.get('pageSize') ?? 20)
      const items = store.filter(
        (item) =>
          (viewer.role === 'admin' || item.requester.id === viewer.id) &&
          (!requestedBy || item.requester.id === requestedBy) &&
          (!status || item.status === status),
      )
      return HttpResponse.json({
        items: items.slice(0, pageSize),
        pagination: { page: 1, pageSize, totalItems: items.length, totalPages: 1 },
      })
    }),
    http.post('/api/requests', async ({ request }) => {
      const body = (await request.json()) as { mediaKey: string; seasonNumber?: number }
      writes.push({ method: 'POST', path: '/api/requests', body })
      const open = store.some(
        (item) =>
          item.requester.id === viewer.id &&
          item.mediaKey === body.mediaKey &&
          (item.status === 'pending' || item.status === 'approved'),
      )
      if (open) {
        return HttpResponse.json(
          { type: 'https://airkino.test/problems/request-already-open', title: 'Open', status: 409 },
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        )
      }
      const created = requestFixture({
        id: `request-${store.length + 1}`,
        mediaKey: body.mediaKey,
        title: 'Dune: Part Two',
        requester: { id: viewer.id, name: 'Test User' },
      })
      store.unshift(created)
      return HttpResponse.json(created, { status: 201 })
    }),
    http.put('/api/requests/:id/approval', ({ params }) => {
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/approval`, body: null })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      item.status = 'approved'
      return HttpResponse.json(item)
    }),
    http.put('/api/requests/:id/rejection', async ({ params, request }) => {
      const body = (await request.json()) as { reason?: string }
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/rejection`, body })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      item.status = 'rejected'
      item.rejectionReason = body.reason ?? null
      return HttpResponse.json(item)
    }),
  )
  return {
    writes,
    as(role: Role) {
      viewer.role = role
      viewer.id = `${role}-1`
    },
  }
}

function requestFixture(overrides: Partial<RequestSummary>): RequestSummary {
  return {
    id: 'request-x',
    mediaKey: 'tmdb:movie:1',
    kind: 'movie',
    seasonNumber: null,
    title: 'A film',
    year: '2026',
    imageUrl: null,
    status: 'pending',
    rejectionReason: null,
    requester: { id: 'user-1', name: 'Test User' },
    download: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

const fromUser = requestFixture({ id: 'request-user', title: 'Dune: Prophecy', kind: 'tv', seasonNumber: 2 })
const fromOther = requestFixture({
  id: 'request-other',
  title: 'The Gilded Age',
  requester: { id: 'other-1', name: 'Bob' },
})

beforeEach(() => {
  window.localStorage.clear()
})

describe('requests', () => {
  it('a user requests a film from its detail page and from New request; a repeat is refused [spec: requests/create]', async () => {
    const api = serveRequests([])
    api.as('user')
    server.use(
      http.get('/api/catalog/movies/:id', () => HttpResponse.json(movieDetails())),
      http.get('/api/catalog/items', () => HttpResponse.json({ items: [movieSummary()] })),
      http.get('/api/catalog/albums', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } }),
      ),
      http.get('/api/catalog/books', () =>
        HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 } }),
      ),
    )
    const { router } = renderApp('/movies/693134', { role: 'user' })

    // A film that is not in the library offers Get it, which is a request.
    fireEvent.click(await screen.findByRole('button', { name: 'Get it' }))
    expect(await screen.findByText('Requested Dune: Part Two')).toBeInTheDocument()
    expect(api.writes).toEqual([{ method: 'POST', path: '/api/requests', body: { mediaKey: 'tmdb:movie:693134' } }])

    await router.navigate('/requests')
    const list = await screen.findByRole('list', { name: 'Requests' })
    const row = within(list).getByRole('listitem', { name: 'Dune: Part Two' })
    expect(within(row).getByText('Pending')).toBeInTheDocument()

    // New request opens the search palette; picking the same film again is refused with a message.
    fireEvent.click(screen.getByRole('button', { name: 'New request' }))
    const dialog = await screen.findByRole('dialog', { name: 'Search' })
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dune' } })
    fireEvent.click(await within(dialog).findByRole('option', { name: /Dune: Part Two/ }))
    expect(await screen.findByText('You have already requested this. It is waiting to be handled.')).toBeInTheDocument()
    expect(api.writes).toHaveLength(2)
  })

  it('a regular user sees only their own requests without approval actions or the user switch [spec: requests/visibility]', async () => {
    const api = serveRequests([fromUser, fromOther])
    api.as('user')
    const view = renderApp('/requests', { role: 'user' })
    const list = await screen.findByRole('list', { name: 'Requests' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Dune: Prophecy'])
    expect(within(list).getByText('Series · Season 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Request scope' })).toBeNull()
    expect(within(list).getByRole('button', { name: 'Withdraw' })).toBeInTheDocument()
    view.unmount()

    api.as('admin')
    renderApp('/requests', { role: 'admin' })
    const adminList = await screen.findByRole('list', { name: 'Requests' })
    await waitFor(() =>
      expect(
        within(adminList)
          .getAllByRole('listitem')
          .map((item) => item.getAttribute('aria-label')),
      ).toEqual(['Dune: Prophecy', 'The Gilded Age']),
    )
    expect(screen.getByRole('group', { name: 'Request scope' })).toBeInTheDocument()
    expect(within(adminList).getAllByRole('button', { name: 'Approve' })).toHaveLength(2)
  })

  it('an administrator approves and rejects with a reason; the badge goes down and the requester sees why [spec: requests/approve-reject]', async () => {
    const api = serveRequests([fromUser, requestFixture({ id: 'request-other', title: 'The Gilded Age' })])
    api.as('admin')
    const view = renderApp('/requests', { role: 'admin' })
    const menu = await screen.findByRole('list', { name: 'Main navigation' })
    const requestsLink = () => within(menu).getByRole('link', { name: /^Request approvals/ })
    await waitFor(() => expect(requestsLink()).toHaveTextContent('2'))
    expect(await screen.findByText('2 pending')).toBeInTheDocument()

    const list = await screen.findByRole('list', { name: 'Requests' })
    const first = within(list).getByRole('listitem', { name: 'Dune: Prophecy' })
    fireEvent.click(within(first).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(requestsLink()).toHaveTextContent('1'))
    expect(await screen.findByText('1 pending')).toBeInTheDocument()

    const second = within(list).getByRole('listitem', { name: 'The Gilded Age' })
    fireEvent.click(within(second).getByRole('button', { name: 'Reject' }))
    const dialog = await screen.findByRole('dialog', { name: 'Reject request' })
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'No good release yet' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(requestsLink()).toHaveTextContent(/^Request approvals$/))
    expect(api.writes.map((write) => [write.path, write.body])).toEqual([
      ['/api/requests/request-user/approval', null],
      ['/api/requests/request-other/rejection', { reason: 'No good release yet' }],
    ])
    view.unmount()

    // The requester sees the rejection and its reason.
    api.as('user')
    renderApp('/requests?status=rejected', { role: 'user' })
    const requesterList = await screen.findByRole('list', { name: 'Requests' })
    const rejected = within(requesterList).getByRole('listitem', { name: 'The Gilded Age' })
    expect(within(rejected).getByText('Rejected')).toBeInTheDocument()
    expect(within(rejected).getByText('No good release yet')).toBeInTheDocument()
  })

  it('shows an approved request with the progress of its download and a release search for administrators', async () => {
    serveRequests([
      requestFixture({
        id: 'request-approved',
        title: 'Avengers',
        status: 'approved',
        download: { id: 'download-1', status: 'running', downloadedBytes: 640, totalBytes: 1000 },
      }),
      requestFixture({ id: 'request-waiting', title: 'Iron Man', status: 'approved', mediaKey: 'tmdb:movie:1726' }),
      requestFixture({
        id: 'request-season',
        title: 'Fake Series',
        status: 'approved',
        kind: 'tv',
        mediaKey: 'tmdb:tv:1399',
        seasonNumber: 2,
      }),
    ]).as('admin')
    renderApp('/requests?status=approved', { role: 'admin' })
    const list = await screen.findByRole('list', { name: 'Requests' })
    expect(within(within(list).getByRole('listitem', { name: 'Avengers' })).getByText('Downloading 64%')).toBeVisible()
    const waiting = within(list).getByRole('listitem', { name: 'Iron Man' })
    expect(within(waiting).getByRole('link', { name: 'Find release' })).toHaveAttribute(
      'href',
      '/movies/1726/releases?request=request-waiting',
    )
    // A season request searches for that season only.
    const season = within(list).getByRole('listitem', { name: 'Fake Series' })
    expect(within(season).getByRole('link', { name: 'Find release' })).toHaveAttribute(
      'href',
      '/series/1399/releases?request=request-season&season=2',
    )
  })
})

it('a season request opens the release search on that season [spec: requests/fulfil]', async () => {
  const queries: string[] = []
  serveRequests([]).as('admin')
  server.use(
    http.get('/api/catalog/series/:id', () =>
      HttpResponse.json({
        ...movieDetails(),
        id: 1399,
        kind: 'tv',
        title: 'Fake Series',
        originalTitle: 'Fake Series',
        englishTitle: 'Fake Series',
        ids: { tmdb: '1399', imdb: null, tvdb: null },
      }),
    ),
    http.get('/api/torrents', ({ request }) => {
      queries.push(new URL(request.url).searchParams.get('q') ?? '')
      return HttpResponse.json({
        items: [torrent('s01', 'Fake.Series.S01.1080p'), torrent('s02', 'Fake.Series.S02.1080p')],
        pagination: { page: 1, pageSize: 50, totalItems: 2, totalPages: 1 },
      })
    }),
  )

  renderApp('/series/1399/releases?request=request-season&season=2', { role: 'admin' })

  expect(await screen.findByText('Fake.Series.S02.1080p')).toBeInTheDocument()
  expect(queries).toContain('Fake Series S02')
  expect(screen.queryByText('Fake.Series.S01.1080p')).not.toBeInTheDocument()
})

function torrent(id: string, title: string) {
  return {
    id,
    downloadTarget: null,
    title,
    fileName: null,
    indexer: 'Indexer',
    size: null,
    quality: {
      resolution: '1080p',
      source: 'unknown',
      codec: null,
      hdr: null,
      audio: null,
      tier: 'unknown',
      warnings: [],
    },
    availability: { tier: 'unknown' },
    seeders: null,
    leechers: null,
    files: null,
    publishDate: null,
    links: { self: `/api/torrents/${id}` },
    resourceRef: 'torrent-ref:v1:test',
    resourceRefExpiresAt: '2026-08-08T00:00:00.000Z',
    sourceType: 'torrent_url',
    infoUrl: null,
    categories: [],
    categoryIds: [],
    indexerFlags: [],
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
  }
}

function movieSummary() {
  return {
    id: 693134,
    kind: 'movie',
    title: 'Dune: Part Two',
    originalTitle: 'Dune: Part Two',
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: '2024',
    rating: 8.2,
    genres: [],
  }
}

function movieDetails() {
  return {
    ...movieSummary(),
    aliases: [],
    englishTitle: 'Dune: Part Two',
    tagline: null,
    status: null,
    homepage: null,
    runtime: null,
    language: 'en',
    country: null,
    director: null,
    writers: [],
    cast: [],
    watch: null,
    videos: [],
    images: [],
    recommendations: [],
    similar: [],
    seasons: [],
    releaseInfo: null,
    ids: { tmdb: '693134', imdb: null, tvdb: null },
  }
}
