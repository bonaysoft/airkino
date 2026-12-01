import { screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const emptyStorages = { items: [], pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 } }

describe('personal settings', () => {
  it('holds only the profile and connectors, and the old storages address opens the system Storages page [spec: settings/personal-only]', async () => {
    server.use(http.get('/api/connectors', () => HttpResponse.json({ items: [] })))
    const settings = renderApp('/settings', { role: 'user' })

    const main = (await screen.findByText('Profile')).closest('main')
    if (!main) throw new Error('Expected the settings page.')
    expect(within(main).getByText('Connectors')).toBeInTheDocument()
    expect(within(main).queryByText(/storage/i)).toBeNull()
    expect(within(main).queryByText(/downloader/i)).toBeNull()
    settings.unmount()

    server.use(http.get('/api/storages', () => HttpResponse.json(emptyStorages)))
    const legacy = renderApp('/storages')
    expect(await screen.findByRole('heading', { level: 1, name: 'Storages' })).toBeInTheDocument()
    expect(legacy.router.state.location.pathname).toBe('/admin/storages')
  })
})

describe('system pages for regular users', () => {
  it('hides Downloaders and Storages and refuses their pages [spec: admin/storage-write-requires-admin]', async () => {
    // The refused pages send the user home; give the home page empty answers.
    server.use(http.get('/api/*', () => HttpResponse.json({ items: [] })))

    for (const path of ['/admin/downloaders', '/admin/storages']) {
      const view = renderApp(path, { role: 'user' })
      await waitFor(() => expect(view.router.state.location.pathname).toBe('/'))
      const menu = screen.getByRole('list', { name: 'Main navigation' })
      expect(within(menu).queryByText('System')).toBeNull()
      expect(within(menu).queryByRole('link', { name: 'Downloaders' })).toBeNull()
      expect(within(menu).queryByRole('link', { name: 'Storages' })).toBeNull()
      expect(screen.queryByRole('heading', { level: 1, name: /Downloaders|Storages/ })).toBeNull()
      view.unmount()
    }
  })
})
