import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { isNavigationItemActive, navigationGroups } from './navigation'

const contentItems = ['Home', 'Films & Series', 'Music', 'Books']
const mineItems = ['Requests', 'Calendar', 'Playlists']
const adminItems = [
  'Overview',
  'Request approvals',
  'Storages',
  'Downloads',
  'Indexing',
  'Metadata',
  'Users',
  'Notifications',
  'Background tasks',
  'Site',
]

describe('app navigation', () => {
  it('lists content first and shows the Admin group only to administrators, on desktop and phone [spec: navigation/rail]', async () => {
    for (const role of ['admin', 'user'] as const) {
      const view = renderApp('/books/saved', { role })
      await screen.findByRole('heading', { level: 1, name: 'Books' })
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

    // An administrator's own requests and the approvals queue are two pages.
    const { router } = renderApp('/requests', { role: 'admin' })
    const menu = await screen.findByRole('list', { name: 'Main navigation' })
    await waitFor(() => expect(activeItems(menu)).toEqual(['Requests']))
    fireEvent.click(within(menu).getByRole('link', { name: /^Request approvals/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/requests'))
    expect(activeItems(menu)).toEqual(['Request approvals'])
  })

  it('shows the activity pill only while a download runs, and it opens the activity panel, which links to My requests [spec: navigation/activity]', async () => {
    let running = 0
    server.use(
      http.get('/api/downloads', () =>
        HttpResponse.json({
          items: [],
          pagination: { page: 1, pageSize: 1, totalItems: running, totalPages: running ? running : 0 },
        }),
      ),
    )
    const first = renderApp('/books/saved', { role: 'user' })
    await screen.findByRole('heading', { level: 1, name: 'Books' })
    expect(screen.queryByRole('button', { name: /^Activity/ })).toBeNull()
    first.unmount()

    running = 2
    renderApp('/books/saved', { role: 'user' })
    const pill = await screen.findByRole('button', { name: 'Activity: 2 downloading' })
    expect(pill).toHaveTextContent('2 downloading')
    fireEvent.click(pill)
    // The pill opens the activity panel, which lists the downloads and links to My requests.
    const panel = await screen.findByRole('region', { name: 'Activity' })
    expect(within(panel).getByRole('link', { name: 'See my requests' })).toHaveAttribute('href', '/requests')
  })

  it('shows one Search tasks button across top bar layouts with no jobs [spec: navigation/search-tasks]', async () => {
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/library/music/collections/missing', () => new HttpResponse(null, { status: 404 })),
    )
    for (const path of [
      '/books/saved',
      '/requests',
      '/downloads',
      '/series/invalid',
      '/library/music/playlists/missing',
    ]) {
      const view = renderApp(path, { role: 'user' })
      const button = await screen.findByRole('button', { name: 'Search tasks' })
      expect(button.closest('header')).toBeInTheDocument()
      fireEvent.click(button)
      const panel = await screen.findByRole('dialog', { name: 'Search tasks' })
      expect(within(panel).getByText('No search tasks')).toBeInTheDocument()
      view.unmount()
    }
  })

  it("sends old Library addresses to each kind's Saved tab and keeps one highlighted rail entry [spec: navigation/library-tabs]", async () => {
    const { router } = renderApp('/library/books')
    await waitFor(() => expect(router.state.location.pathname).toBe('/books/saved'))
    expect(await screen.findByRole('link', { name: 'Saved', current: 'page' })).toBeInTheDocument()
    expect(activeItems(screen.getByRole('list', { name: 'Main navigation' }))).toEqual(['Books'])

    await act(() => router.navigate('/library/music'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/music/saved'))
    expect(await screen.findByRole('link', { name: 'Saved', current: 'page' })).toBeInTheDocument()
    expect(activeItems(screen.getByRole('list', { name: 'Main navigation' }))).toEqual(['Music'])

    await act(() => router.navigate('/library'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/films/saved'))
    expect(await screen.findByRole('link', { name: 'Saved', current: 'page' })).toBeInTheDocument()
    expect(activeItems(screen.getByRole('list', { name: 'Main navigation' }))).toEqual(['Films & Series'])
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

describe('isNavigationItemActive', () => {
  it('highlights the admin overview only on its own address, not on the admin pages under it', () => {
    const overview = navigationGroups
      .flatMap((group) => group.items)
      .find((item) => item.labelKey === 'navAdminOverview')
    if (!overview) throw new Error('Expected the overview item.')
    expect(overview.to).toBe('/admin')
    expect(isNavigationItemActive(overview, { pathname: '/admin' }, true)).toBe(true)
    expect(isNavigationItemActive(overview, { pathname: '/admin/storages' }, true)).toBe(false)
  })
})

describe('the user menu', () => {
  it('switches the appearance, the same choice as Settings › Account [spec: settings/appearance-menu]', async () => {
    window.localStorage.removeItem('airkino.theme')
    renderApp('/books/saved', { role: 'user' })
    await screen.findByRole('heading', { level: 1, name: 'Books' })

    fireEvent.click(screen.getAllByRole('button', { name: /Test User/ })[0] as HTMLElement)
    const appearance = await screen.findByRole('menuitem', { name: /Appearance/ })
    expect(appearance).toHaveTextContent('System')

    fireEvent.click(appearance)
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('airkino.theme')).toBe('light')
  })
})
