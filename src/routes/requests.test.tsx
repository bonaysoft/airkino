import type { RequestRelease, RequestSummary } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import { globalSearchHandler } from '@/test/global-search'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

type Role = 'admin' | 'user'

const terminal = new Set(['completed', 'failed', 'canceled'])

function stageOf(item: RequestSummary): RequestSummary['stage'] {
  if (item.status === 'pending' || item.status === 'rejected') return item.status
  if (item.download && !terminal.has(item.download.status)) return 'downloading'
  if (item.status === 'completed') return 'completed'
  if (item.download?.status === 'failed') return 'failed'
  return item.fulfilmentMessage ? 'waiting' : 'searching'
}

/** An in-memory requests API with the server's visibility, grouping and state rules. */
function serveRequests(initial: RequestSummary[]) {
  const store = initial.map((item) => structuredClone(item))
  const writes: Array<{ method: string; path: string; body: unknown }> = []
  const viewer = { id: 'user-1', role: 'user' as Role }
  const present = (item: RequestSummary) => ({ ...item, stage: stageOf(item) })
  server.use(
    http.get('/api/requests', ({ request }) => {
      const url = new URL(request.url)
      const status = url.searchParams.get('status')
      const group = url.searchParams.get('group')
      const requestedBy = url.searchParams.get('requestedByUserId')
      const pageSize = Number(url.searchParams.get('pageSize') ?? 20)
      const items = store.filter(
        (item) =>
          (viewer.role === 'admin' || item.requester.id === viewer.id) &&
          (!requestedBy || item.requester.id === requestedBy) &&
          (!status || item.status === status) &&
          (group !== 'active' || item.status === 'pending' || item.status === 'approved') &&
          (group !== 'following' || (item.follow && item.status !== 'rejected')) &&
          (group !== 'attention' || ['waiting', 'failed'].includes(stageOf(item))),
      )
      return HttpResponse.json({
        items: items.slice(0, pageSize).map(present),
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
      return HttpResponse.json(present(created), { status: 201 })
    }),
    http.put('/api/requests/:id/approval', ({ params }) => {
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/approval`, body: null })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      item.status = 'approved'
      return HttpResponse.json(present(item))
    }),
    http.put('/api/requests/:id/rejection', async ({ params, request }) => {
      const body = (await request.json()) as { reason?: string }
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/rejection`, body })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      item.status = 'rejected'
      item.rejectionReason = body.reason ?? null
      return HttpResponse.json(present(item))
    }),
    http.put('/api/requests/:id/cancellation', ({ params }) => {
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/cancellation`, body: null })
      const index = store.findIndex((candidate) => candidate.id === params.id)
      if (index < 0) return new HttpResponse(null, { status: 404 })
      store.splice(index, 1)
      return new HttpResponse(null, { status: 204 })
    }),
    http.post('/api/requests/:id/searches', ({ params }) => {
      writes.push({ method: 'POST', path: `/api/requests/${params.id}/searches`, body: null })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      return HttpResponse.json(present(item), { status: 202 })
    }),
    http.get('/api/requests/:id/releases', () => HttpResponse.json({ items: releases })),
    http.put('/api/requests/:id/fulfilment', async ({ params, request }) => {
      const body = await request.json()
      writes.push({ method: 'PUT', path: `/api/requests/${params.id}/fulfilment`, body })
      const item = store.find((candidate) => candidate.id === params.id)
      if (!item) return new HttpResponse(null, { status: 404 })
      item.fulfilmentMessage = null
      item.download = { id: 'download-picked', status: 'submitted', downloadedBytes: 0, totalBytes: null }
      return HttpResponse.json(present(item))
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
    bookFormat: null,
    followScope: null,
    followFormat: null,
    title: 'A film',
    year: '2026',
    imageUrl: null,
    status: 'pending',
    stage: 'pending',
    rejectionReason: null,
    requester: { id: 'user-1', name: 'Test User' },
    download: null,
    follow: false,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    nextSearchAt: null,
    nextAirDate: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  }
}

const releases: RequestRelease[] = [
  {
    id: 'release-remux',
    title: 'Zone.of.Interest.2023.2160p.UHD.BluRay.REMUX.HDR.HEVC.TrueHD.Atmos-FGT',
    magnetUrl: `magnet:?xt=urn:btih:${'a'.repeat(40)}`,
    infoHash: 'a'.repeat(40),
    quality: '2160p',
    source: 'REMUX',
    hdr: 'HDR',
    codec: 'x265',
    sizeBytes: 58_200_000_000,
    seeders: 212,
    indexer: 'Knaben',
    accepted: false,
    rejection: 'too-large',
    browserPlayable: false,
  },
  {
    id: 'release-web',
    title: 'The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264',
    magnetUrl: `magnet:?xt=urn:btih:${'b'.repeat(40)}`,
    infoHash: 'b'.repeat(40),
    quality: '1080p',
    source: 'WEB-DL',
    hdr: null,
    codec: 'x264',
    sizeBytes: 3_200_000_000,
    seeders: 1204,
    indexer: 'Knaben',
    accepted: true,
    rejection: null,
    browserPlayable: true,
  },
]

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
    const searchScopes: string[] = []
    server.use(
      http.get('/api/catalog/movies/:id', () => HttpResponse.json(movieDetails())),
      globalSearchHandler({ media: [movieSummary()] }, (scope) => searchScopes.push(scope)),
    )
    const { router } = renderApp('/movies/693134', { role: 'user' })

    // A film that is not in the library offers Get it, which is a request.
    fireEvent.click(await screen.findByRole('button', { name: 'Request' }))
    expect(await screen.findByText('Requested Dune: Part Two')).toBeInTheDocument()
    expect(api.writes).toEqual([{ method: 'POST', path: '/api/requests', body: { mediaKey: 'tmdb:movie:693134' } }])

    await router.navigate('/requests?view=list')
    const list = await screen.findByRole('list', { name: 'On the way' })
    const row = within(list).getByRole('listitem', { name: 'Dune: Part Two' })
    expect(within(row).getByText('Waiting for approval')).toBeInTheDocument()

    // New request opens the search palette; picking the same film again is refused with a message.
    fireEvent.click(screen.getByRole('button', { name: 'New request' }))
    const dialog = await screen.findByRole('dialog', { name: 'Search' })
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 'dune' } })
    const movie = await within(dialog).findByRole('option', { name: /Dune: Part Two/ })
    expect(searchScopes).toEqual(['pick'])
    expect(within(dialog).queryByRole('button', { name: /^People|^Artists|^Novels/ })).toBeNull()
    fireEvent.click(movie)
    expect(await screen.findByText('You have already requested this. It is waiting to be handled.')).toBeInTheDocument()
    expect(api.writes).toHaveLength(2)
  })

  it('a regular user sees only their own requests without approval actions; administrators see every request [spec: requests/visibility]', async () => {
    const api = serveRequests([fromUser, fromOther])
    api.as('user')
    const view = renderApp('/requests?view=list', { role: 'user' })
    const list = await screen.findByRole('list', { name: 'On the way' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual(['Dune: Prophecy'])
    expect(within(list).getByText('Season 2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(within(list).getByRole('button', { name: 'Withdraw Dune: Prophecy' })).toBeInTheDocument()
    view.unmount()

    api.as('admin')
    renderApp('/admin/requests?tab=all', { role: 'admin' })
    const table = await screen.findByRole('table')
    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('row')
          .slice(1)
          .map((row) => row.getAttribute('aria-label')),
      ).toEqual(['Dune: Prophecy', 'The Gilded Age']),
    )
    expect(within(table).getAllByRole('button', { name: 'Approve' })).toHaveLength(2)
  })

  it('an administrator approves and rejects with a reason; the badge goes down and the requester sees why [spec: requests/approve-reject]', async () => {
    const api = serveRequests([fromUser, requestFixture({ id: 'request-other', title: 'The Gilded Age' })])
    api.as('admin')
    const view = renderApp('/admin/requests', { role: 'admin' })
    const menu = await screen.findByRole('list', { name: 'Main navigation' })
    const requestsLink = () => within(menu).getByRole('link', { name: /^Request approvals/ })
    await waitFor(() => expect(requestsLink()).toHaveTextContent('2'))
    const tabs = screen.getByRole('group', { name: 'Request groups' })
    await waitFor(() => expect(within(tabs).getByRole('button', { name: /Awaiting approval/ })).toHaveTextContent('2'))

    const table = await screen.findByRole('table')
    fireEvent.click(
      within(within(table).getByRole('row', { name: 'Dune: Prophecy' })).getByRole('button', { name: 'Approve' }),
    )
    await waitFor(() => expect(requestsLink()).toHaveTextContent('1'))

    fireEvent.click(
      within(within(table).getByRole('row', { name: 'The Gilded Age' })).getByRole('button', { name: 'Reject' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Reject request' })
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'No good release yet' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }))
    await waitFor(() => expect(requestsLink()).toHaveTextContent(/^Request approvals$/))
    expect(api.writes.map((write) => [write.path, write.body])).toEqual([
      ['/api/requests/request-user/approval', null],
      ['/api/requests/request-other/rejection', { reason: 'No good release yet' }],
    ])
    view.unmount()

    // The requester sees the rejection and its reason under Not approved.
    api.as('user')
    renderApp('/requests?tab=rejected&view=list', { role: 'user' })
    const requesterList = await screen.findByRole('list', { name: 'Not approved' })
    const rejected = within(requesterList).getByRole('listitem', { name: 'The Gilded Age' })
    expect(within(rejected).getByText('Administrator: No good release yet')).toBeInTheDocument()
    expect(within(rejected).getByRole('button', { name: 'Request again' })).toBeInTheDocument()

    // Asking again beyond the weekly quota says why beside the button.
    server.use(
      http.post('/api/requests', () =>
        HttpResponse.json(
          {
            type: 'https://airkino.test/problems/request-quota-exceeded',
            status: 429,
            kind: 'tv',
            limit: 0,
            retryAt: null,
          },
          { status: 429 },
        ),
      ),
    )
    fireEvent.click(within(rejected).getByRole('button', { name: 'Request again' }))
    expect(await within(rejected).findByRole('alert')).toHaveTextContent(
      'Your administrator allows you no season requests.',
    )
  })

  it('groups my requests by where they stand, with progress, Play now and Cancel while downloading [spec: requests/my-requests]', async () => {
    const api = serveRequests([
      requestFixture({
        id: 'request-downloading',
        title: 'Avengers',
        mediaKey: 'tmdb:movie:299534',
        status: 'approved',
        download: { id: 'download-1', status: 'running', downloadedBytes: 640, totalBytes: 1000 },
      }),
      requestFixture({
        id: 'request-waiting',
        title: 'Iron Man',
        status: 'approved',
        fulfilmentMessage: 'no-release',
        fulfilmentDetail: null,
        mediaKey: 'tmdb:movie:1726',
      }),
      requestFixture({ id: 'request-done', title: 'Arrival', status: 'completed' }),
      requestFixture({
        id: 'request-follow',
        title: 'Severance',
        kind: 'tv',
        mediaKey: 'tmdb:tv:95396',
        seasonNumber: 3,
        status: 'completed',
        follow: true,
        nextAirDate: '2026-12-11',
      }),
      requestFixture({ id: 'request-no', title: 'Big Film', status: 'rejected', rejectionReason: 'Too large' }),
    ])
    api.as('user')
    const { router } = renderApp('/requests', { role: 'user' })

    // Poster view: one status line per request, and a progress bar only while downloading.
    const grid = await screen.findByRole('list', { name: 'On the way' })
    const downloading = within(grid).getByRole('link', { name: 'Avengers' })
    expect(downloading).toHaveTextContent('Arriving · 64%')
    expect(within(downloading).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '64')
    expect(within(grid).getByRole('link', { name: 'Iron Man' })).toHaveTextContent('Waiting for a release')
    expect(within(within(grid).getByRole('link', { name: 'Iron Man' })).queryByRole('progressbar')).toBeNull()
    const tabs = screen.getByRole('group', { name: 'Request groups' })
    const header = screen.getByRole('heading', { level: 1, name: 'Requests' }).closest('header')
    expect(header).toBeInTheDocument()
    expect(header).not.toContainElement(tabs)
    await waitFor(() => expect(within(tabs).getByRole('button', { name: /On the way/ })).toHaveTextContent('2'))

    // List view: Play now opens the player on the download; Cancel asks first, then stops it.
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    await waitFor(() => expect(router.state.location.search).toBe('?view=list'))
    const list = await screen.findByRole('list', { name: 'On the way' })
    const row = within(list).getByRole('listitem', { name: 'Avengers' })
    expect(within(row).getByRole('link', { name: 'Play now' })).toHaveAttribute('href', '/watch/movie/299534')
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel Avengers' }))
    const confirm = await screen.findByRole('dialog', { name: 'Cancel Avengers?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Stop and withdraw' }))
    await waitFor(() =>
      expect(api.writes).toContainEqual({
        method: 'PUT',
        path: '/api/requests/request-downloading/cancellation',
        body: null,
      }),
    )
    await waitFor(() => expect(within(list).queryByRole('listitem', { name: 'Avengers' })).toBeNull())
    expect(
      within(within(list).getByRole('listitem', { name: 'Iron Man' })).getByRole('button', { name: 'Retry now' }),
    ).toBeInTheDocument()

    // The other tabs.
    fireEvent.click(within(tabs).getByRole('button', { name: /Recently added/ }))
    const added = await screen.findByRole('list', { name: 'Recently added' })
    expect(within(added).getByRole('listitem', { name: 'Arrival' })).toHaveTextContent('Added today')
    fireEvent.click(within(tabs).getByRole('button', { name: /Following/ }))
    const following = await screen.findByRole('list', { name: 'Following' })
    const followed = within(following).getByRole('listitem', { name: 'Severance' })
    expect(followed).toHaveTextContent('Next episode Dec 11')
    expect(within(followed).getByRole('button', { name: 'Stop following' })).toBeInTheDocument()
    fireEvent.click(within(tabs).getByRole('button', { name: /Not approved/ }))
    expect(await screen.findByRole('list', { name: 'Not approved' })).toHaveTextContent('Administrator: Too large')
  })

  it('an administrator picks a release by hand for a request that could not be fetched [spec: requests/manual-pick]', async () => {
    const api = serveRequests([
      requestFixture({
        id: 'request-waiting',
        title: 'The Zone of Interest',
        status: 'approved',
        fulfilmentMessage: 'no-release',
        fulfilmentDetail: null,
        mediaKey: 'tmdb:movie:467244',
        requester: { id: 'other-1', name: 'Mum' },
      }),
      requestFixture({ id: 'request-pending', title: 'Pending film' }),
    ])
    api.as('admin')
    renderApp('/admin/requests?tab=attention', { role: 'admin' })
    const table = await screen.findByRole('table')
    const row = await within(table).findByRole('row', { name: 'The Zone of Interest' })
    expect(within(row).getByText('No release passes the rules')).toBeInTheDocument()
    expect(within(table).queryByRole('row', { name: 'Pending film' })).toBeNull()

    fireEvent.click(within(row).getByRole('button', { name: 'Search by hand' }))
    const dialog = await screen.findByRole('dialog', { name: 'Pick a release for The Zone of Interest' })
    expect(await within(dialog).findByText('2 results · by seeders')).toBeInTheDocument()
    const rows = within(dialog).getAllByRole('row').slice(1)
    // Sorted by seeders; the release the rules accept is marked.
    expect(rows[0]).toHaveTextContent('The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264')
    expect(rows[0]).toHaveTextContent('Passes rules')
    expect(rows[1]).not.toHaveTextContent('Passes rules')

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Pick The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264' }),
    )
    await waitFor(() =>
      expect(api.writes).toContainEqual({
        method: 'PUT',
        path: '/api/requests/request-waiting/fulfilment',
        body: {
          title: 'The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264',
          magnetUrl: `magnet:?xt=urn:btih:${'b'.repeat(40)}`,
          infoHash: 'b'.repeat(40),
          indexer: 'Knaben',
        },
      }),
    )
    // Started, the request leaves Could not fetch.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Pick a release/ })).toBeNull())
    await waitFor(() => expect(screen.queryByRole('table')).toBeNull())
  })

  it('the activity panel lists downloads and requests that need attention, and links to My requests [spec: requests/activity]', async () => {
    const api = serveRequests([
      requestFixture({
        id: 'request-downloading',
        title: 'Avengers',
        mediaKey: 'tmdb:movie:299534',
        status: 'approved',
        download: { id: 'download-1', status: 'running', downloadedBytes: 620, totalBytes: 1000 },
      }),
      requestFixture({
        id: 'request-waiting',
        title: 'Iron Man',
        status: 'approved',
        fulfilmentMessage: 'no-release',
        fulfilmentDetail: null,
      }),
    ])
    api.as('user')
    const { router } = renderApp('/books/saved', { role: 'user' })
    const pill = await screen.findByRole('button', { name: 'Activity: 1 downloading' })
    fireEvent.click(pill)
    const panel = await screen.findByRole('region', { name: 'Activity' })
    expect(within(panel).getByText('Arriving · 62%')).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: 'Play now' })).toHaveAttribute('href', '/watch/movie/299534')
    expect(within(panel).getByRole('button', { name: 'Cancel Avengers' })).toBeInTheDocument()
    expect(within(panel).getByText('Needs attention')).toBeInTheDocument()
    fireEvent.click(within(panel).getByRole('button', { name: 'Retry now' }))
    await waitFor(() =>
      expect(api.writes).toContainEqual({ method: 'POST', path: '/api/requests/request-waiting/searches', body: null }),
    )
    fireEvent.click(within(panel).getByRole('link', { name: 'See my requests' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/requests'))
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
