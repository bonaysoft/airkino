import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const contentItems = ['Home', 'Films & Series', 'Music', 'Books']
const mineItems = ['Playlists', 'Calendar', 'My requests']
const adminItems = ['Overview', 'Request approvals', 'Storages', 'Downloads', 'Indexing', 'Metadata']

describe('app navigation', () => {
  it('lists content first and shows the Admin group only to administrators, on desktop and phone [spec: navigation/rail]', async () => {
    for (const role of ['admin', 'user'] as const) {
      const view = renderApp('/library/books', { role })
      await screen.findByRole('heading', { level: 1, name: 'Library' })
      const expected =
        role === 'admin'
          ? { groups: ['Mine', 'Admin'], items: [...contentItems, ...mineItems, ...adminItems] }
          : { groups: ['Mine'], items: [...contentItems, ...mineItems] }

      const desktopMenu = screen.getByRole('list', { name: 'Main navigation' })
      expect(menuGroups(desktopMenu)).toEqual(expected.groups)
      expect(menuItems(desktopMenu)).toEqual(expected.items)
      expect(activeItems(desktopMenu)).toEqual(['Books'])

      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))
      const drawer = await screen.findByRole('dialog')
      const phoneMenu = within(drawer).getByRole('list', { name: 'Main navigation' })
      expect(menuGroups(phoneMenu)).toEqual(expected.groups)
      expect(menuItems(phoneMenu)).toEqual(expected.items)
      view.unmount()
    }

    // One path, two items: an administrator's own requests and the approvals queue.
    const { router } = renderApp('/requests?scope=mine', { role: 'admin' })
    const menu = await screen.findByRole('list', { name: 'Main navigation' })
    await waitFor(() => expect(activeItems(menu)).toEqual(['My requests']))
    fireEvent.click(within(menu).getByRole('link', { name: /^Request approvals/ }))
    await waitFor(() => expect(router.state.location.search).toBe(''))
    expect(activeItems(menu)).toEqual(['Request approvals'])
  })

  it('shows the activity pill only while a download runs, and it opens the downloads [spec: navigation/activity]', async () => {
    let running = 0
    server.use(
      http.get('/api/downloads', () =>
        HttpResponse.json({
          items: [],
          pagination: { page: 1, pageSize: 1, totalItems: running, totalPages: running ? running : 0 },
        }),
      ),
    )
    const first = renderApp('/library/books', { role: 'user' })
    await screen.findByRole('heading', { level: 1, name: 'Library' })
    expect(screen.queryByRole('link', { name: /^Activity/ })).toBeNull()
    first.unmount()

    running = 2
    const { router } = renderApp('/library/books', { role: 'user' })
    const pill = await screen.findByRole('link', { name: 'Activity: 2 downloading' })
    expect(pill).toHaveTextContent('2 downloading')
    fireEvent.click(pill)
    await waitFor(() => expect(router.state.location.pathname).toBe('/downloads'))
  })

  it('switches library collections from the header and keeps one highlighted rail entry [spec: navigation/library-tabs]', async () => {
    const { router } = renderApp('/library/media')
    await screen.findByRole('heading', { level: 1, name: 'Library' })

    for (const [label, pathname, railItem] of [
      ['Music', '/library/music/playlists', 'Playlists'],
      ['Books', '/library/books', 'Books'],
      ['Film & TV', '/library/media', 'Films & Series'],
    ] as const) {
      const sections = screen.getByRole('navigation', { name: 'Library sections' })
      fireEvent.click(within(sections).getByRole('link', { name: new RegExp(`^${label}`) }))
      await waitFor(() => expect(router.state.location.pathname).toBe(pathname))
      const currentSections = screen.getByRole('navigation', { name: 'Library sections' })
      expect(within(currentSections).getByRole('link', { current: 'page' })).toHaveTextContent(label)
      const menu = screen.getByRole('list', { name: 'Main navigation' })
      expect(activeItems(menu)).toEqual([railItem])
    }
  })

  it('filters movies from the header toolbar and resets to the defaults [spec: navigation/discover-header]', async () => {
    const requests: URL[] = []
    server.use(
      http.get('/api/catalog/genres', () =>
        HttpResponse.json({
          items: [
            { id: 28, name: 'Action' },
            { id: 18, name: 'Drama' },
          ],
        }),
      ),
      http.get('/api/catalog/movies', ({ request }) => {
        const url = new URL(request.url)
        requests.push(url)
        const filtered = url.searchParams.get('genreId') === '18'
        const items = filtered ? [movie(2, 'Drama Pick')] : [movie(1, 'Popular Pick'), movie(2, 'Drama Pick')]
        return HttpResponse.json({
          items,
          pagination: { page: 1, pageSize: 20, totalItems: filtered ? 1 : 2, totalPages: 1 },
        })
      }),
    )
    const { router } = renderApp('/movies')

    await screen.findByText('Popular Pick')
    const header = pageHeader('Movies')
    expect(within(header).getByTitle('2 results')).toHaveTextContent('2')
    expect(within(header).queryByRole('button', { name: 'Reset filters' })).toBeNull()

    fireEvent.click(within(header).getByRole('combobox', { name: 'Genre' }))
    const option = await screen.findByRole('option', { name: 'Drama' })
    fireEvent.mouseMove(option)
    fireEvent.mouseUp(option)
    fireEvent.click(option)

    expect(await within(header).findByTitle('1 results')).toHaveTextContent('1')
    expect(screen.getByText('Drama Pick')).toBeInTheDocument()
    expect(screen.queryByText('Popular Pick')).toBeNull()
    expect(router.state.location.search).toBe('?genre=18')
    expect(requests.at(-1)?.searchParams.get('genreId')).toBe('18')

    fireEvent.click(within(header).getByRole('button', { name: 'Reset filters' }))
    expect(await within(header).findByTitle('2 results')).toHaveTextContent('2')
    expect(screen.getByText('Popular Pick')).toBeInTheDocument()
    expect(router.state.location.search).toBe('')
    expect(within(header).getByRole('combobox', { name: 'Genre' })).toHaveTextContent('All')
    expect(within(header).queryByRole('button', { name: 'Reset filters' })).toBeNull()
  })

  it('summarises, filters and clears completed downloads from the header [spec: navigation/downloads-header]', async () => {
    let tasks = [
      download('running-1', 'running', 512),
      download('completed-1', 'completed', 0),
      download('completed-2', 'completed', 0),
      download('failed-1', 'failed', 0),
    ]
    const deleted: string[] = []
    server.use(
      http.get('/api/downloads', ({ request }) => {
        const url = new URL(request.url)
        const status = url.searchParams.get('status')
        const pageSize = Number(url.searchParams.get('pageSize'))
        const matching = tasks.filter((task) => !status || task.status === status)
        return HttpResponse.json({
          items: matching.slice(0, pageSize),
          pagination: { page: 1, pageSize, totalItems: matching.length, totalPages: 1 },
        })
      }),
      http.delete('/api/downloads/:id', ({ params }) => {
        deleted.push(String(params.id))
        tasks = tasks.filter((task) => task.id !== params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { router } = renderApp('/downloads')

    await screen.findByRole('heading', { level: 1, name: 'Downloads' })
    const header = pageHeader('Downloads')
    expect(await within(header).findByText('1 active · ↓ 512 B/s')).toBeInTheDocument()
    const statuses = within(header).getByRole('group', { name: 'Status' })
    await waitFor(() =>
      expect(
        within(statuses)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(['All4', 'Downloading1', 'Paused0', 'Completed2', 'Failed1', 'Canceled0']),
    )
    expect(await screen.findAllByRole('article')).toHaveLength(4)

    fireEvent.click(within(statuses).getByRole('button', { name: /^Completed/ }))
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2))
    expect(router.state.location.search).toBe('?status=completed')

    fireEvent.click(within(header).getByRole('button', { name: 'Clear completed' }))
    await waitFor(() =>
      expect(within(statuses).getByRole('button', { name: /^Completed/ })).toHaveTextContent('Completed0'),
    )
    expect(deleted.sort()).toEqual(['completed-1', 'completed-2'])
    expect(within(statuses).getByRole('button', { name: /^All/ })).toHaveTextContent('All2')
    expect(screen.queryAllByRole('article')).toHaveLength(0)
    expect(within(header).getByRole('button', { name: 'Clear completed' })).toBeDisabled()
  })
})

function pageHeader(title: string) {
  const header = screen.getByRole('heading', { level: 1, name: title }).closest('header')
  if (!header) throw new Error(`Expected the ${title} page header.`)
  return header
}

function menuGroups(menu: HTMLElement) {
  return Array.from(menu.querySelectorAll('[data-nav-group-label]'), (label) => label.textContent)
}

function menuItems(menu: HTMLElement) {
  return within(menu)
    .getAllByRole('link')
    .map((link) => link.textContent)
}

function activeItems(menu: HTMLElement) {
  return within(menu)
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)
}

function movie(id: number, title: string) {
  return {
    id,
    kind: 'movie',
    title,
    originalTitle: `${title} (original)`,
    overview: '',
    posterUrl: null,
    backdropUrl: null,
    releaseYear: '2026',
    rating: 7,
    genres: [],
  }
}

function download(id: string, status: 'running' | 'completed' | 'failed', downloadBps: number) {
  return {
    id,
    resourceRef: 'torrent-ref:v1:test',
    resourceKind: 'search_result',
    resourceKey: `release:${id}`,
    downloaderId: 'zpan-1',
    downloaderName: 'ZPan',
    downloaderKind: 'airkino_agent',
    managementSupported: true,
    monitoringSupported: true,
    submissionRecoverySupported: true,
    pollingRequired: false,
    sourceType: 'magnet',
    name: `Fixture ${id}`,
    targetFolder: '/media',
    category: null,
    tags: [],
    status,
    stage: status === 'running' ? 'downloading' : null,
    externalTaskId: `task-${id}`,
    downstreamStatus: status,
    progress: {
      downloadedBytes: 100,
      storageUploadedBytes: 0,
      totalBytes: 1_000,
      downloadBps,
      storageUploadBps: 0,
    },
    result: null,
    error: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    completedAt: null,
    links: {},
  }
}
