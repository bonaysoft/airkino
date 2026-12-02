import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const emptyStorages = { items: [], pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 } }

describe('personal settings', () => {
  it('holds only the profile and connectors, and the old storages address opens the system Storages page [spec: settings/personal-only]', async () => {
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/stremio-addon', () => HttpResponse.json(stremioLink('first'))),
    )
    serveAccount()
    const settings = renderApp('/settings', { role: 'user' })

    const main = (await screen.findByRole('heading', { level: 2, name: 'Account' })).closest('main')
    if (!main) throw new Error('Expected the settings page.')
    expect(within(main).getByRole('heading', { level: 2, name: 'Players' })).toBeInTheDocument()
    expect(within(main).getByRole('heading', { level: 2, name: 'Imports' })).toBeInTheDocument()
    expect(within(main).queryByText(/storage/i)).toBeNull()
    expect(within(main).queryByText(/downloader/i)).toBeNull()
    settings.unmount()

    server.use(
      http.get('/api/storages', () => HttpResponse.json(emptyStorages)),
      http.get('/api/storage-usage', () =>
        HttpResponse.json({ storages: [], library: { movies: 0, series: 0, episodes: 0 } }),
      ),
      http.get('/api/storage-scans', () => HttpResponse.json(emptyStorages)),
      http.get('/api/storage-scan-files', () => HttpResponse.json({ items: [] })),
    )
    const legacy = renderApp('/storages')
    expect(await screen.findByRole('heading', { level: 2, name: 'Storages' })).toBeInTheDocument()
    expect(legacy.router.state.location.pathname).toBe('/admin/storages')
  })
})

function serveAccount({ sessions = 1 }: { sessions?: number } = {}) {
  server.use(
    http.get('/auth/passkey/list-user-passkeys', () =>
      HttpResponse.json([{ id: 'pk-1', name: 'Mac · Safari', createdAt: '2026-11-30T10:00:00.000Z' }]),
    ),
    http.get('/auth/list-sessions', () =>
      HttpResponse.json(
        Array.from({ length: sessions }, (_, index) => ({
          id: `session-${index}`,
          userAgent:
            index === 0
              ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15'
              : 'Mozilla/5.0 (iPad) Safari/604.1',
          updatedAt: new Date().toISOString(),
        })),
      ),
    ),
    http.get('/auth/get-session', () => HttpResponse.json({ session: { id: 'session-0' }, user: { id: 'user-1' } })),
  )
}

describe('Settings › Account', () => {
  it('changes the password, manages passkeys, lists devices and signs out [spec: auth/account-security]', async () => {
    let changed: unknown
    let removedPasskey: unknown
    let othersSignedOut = false
    let signedOut = false
    serveAccount({ sessions: 2 })
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/stremio-addon', () => HttpResponse.json(stremioLink('first'))),
      http.post('/auth/change-password', async ({ request }) => {
        changed = await request.json()
        const body = changed as { currentPassword: string }
        if (body.currentPassword === 'wrong') {
          return HttpResponse.json({ code: 'INVALID_PASSWORD' }, { status: 400 })
        }
        return HttpResponse.json({ token: null, user: {} })
      }),
      http.post('/auth/passkey/delete-passkey', async ({ request }) => {
        removedPasskey = await request.json()
        return HttpResponse.json({ status: true })
      }),
      http.post('/auth/revoke-other-sessions', () => {
        othersSignedOut = true
        return HttpResponse.json({ status: true })
      }),
      http.post('/auth/sign-out', () => {
        signedOut = true
        return HttpResponse.json({ success: true })
      }),
      http.get('/api/app-passwords', () => HttpResponse.json({ items: [] })),
    )
    const member = {
      user: {
        id: 'user-1',
        name: 'Mama',
        email: 'mama@example.com',
        image: null,
        role: 'user',
        mustChangePassword: false,
      },
      passwordReset: 'administrator',
    }
    const { router } = renderApp('/settings', {
      session: () => (signedOut ? { user: null, setupRequired: false, passwordReset: 'administrator' } : member),
    })

    expect(await screen.findByText('This device · Mac · Safari')).toBeInTheDocument()
    expect(screen.getByText('iPad · Safari')).toBeInTheDocument()
    expect(screen.getByText('2 signed in')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
    fireEvent.change(await screen.findByLabelText('Current password'), { target: { value: 'wrong' } })
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'orbit-lamp-77' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('The current password is incorrect')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'old-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByLabelText('Current password')).toBeNull())
    expect(changed).toEqual({
      currentPassword: 'old-password',
      newPassword: 'orbit-lamp-77',
      revokeOtherSessions: true,
    })

    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('Remove the passkey “Mac · Safari”?')).toBeInTheDocument()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removedPasskey).toEqual({ id: 'pk-1' }))

    fireEvent.click(screen.getByRole('button', { name: 'Sign out other devices' }))
    await waitFor(() => expect(othersSignedOut).toBe(true))

    fireEvent.click(
      within(screen.getByText('Signed-in devices').closest('div')?.parentElement as HTMLElement).getByRole('button', {
        name: 'Sign out',
      }),
    )
    await waitFor(() => expect(signedOut).toBe(true))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })
})

describe('Settings › Account › Appearance', () => {
  afterEach(() => {
    window.localStorage.clear()
    delete document.documentElement.dataset.theme
  })

  it('follows the system by default and remembers Light or Dark [spec: settings/appearance]', async () => {
    serveAccount()
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/stremio-addon', () => HttpResponse.json(stremioLink('first'))),
    )
    const first = renderApp('/settings', { role: 'user' })

    const appearance = await screen.findByRole('group', { name: 'Appearance' })
    expect(within(appearance).getByRole('radio', { name: 'System' })).toBeChecked()

    fireEvent.click(within(appearance).getByRole('radio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem('airkino.theme')).toBe('light')
    first.unmount()

    // Back on the page later, the choice is still there.
    renderApp('/settings', { role: 'user' })
    const again = await screen.findByRole('group', { name: 'Appearance' })
    expect(within(again).getByRole('radio', { name: 'Light' })).toBeChecked()
    fireEvent.click(within(again).getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem('airkino.theme')).toBe('dark')
  })
})

describe('the Stremio addon card', () => {
  it('shows the addon link and replaces it on reset', async () => {
    let resets = 0
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/stremio-addon', () => HttpResponse.json(stremioLink('first'))),
      http.post('/api/stremio-addon/tokens', () => {
        resets += 1
        return HttpResponse.json(stremioLink('second'), { status: 201 })
      }),
    )
    serveAccount()
    renderApp('/settings', { role: 'user' })

    const field = await screen.findByLabelText('Addon URL')
    await waitFor(() => expect(field).toHaveValue(stremioLink('first').manifestUrl))
    fireEvent.click(screen.getByRole('button', { name: 'Reset link' }))
    await waitFor(() => expect(field).toHaveValue(stremioLink('second').manifestUrl))
    expect(resets).toBe(1)
  })
})

describe('Settings › Players', () => {
  it('copies the server address, creates and revokes app passwords, and picks the default player [spec: settings/players]', async () => {
    const passwords = [
      {
        id: 'ap-1',
        name: 'Living room · Infuse',
        createdAt: '2026-11-01T00:00:00.000Z',
        lastUsedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      },
    ]
    let created: unknown
    let revoked: string | null = null
    let defaultPlayer: unknown = null
    server.use(
      http.get('/api/connectors', () => HttpResponse.json({ items: [] })),
      http.get('/api/stremio-addon', () => HttpResponse.json(stremioLink('first'))),
      http.get('/api/app-passwords', () => HttpResponse.json({ items: passwords })),
      http.post('/api/app-passwords', async ({ request }) => {
        created = await request.json()
        passwords.push({ id: 'ap-2', name: 'MacBook · IINA', createdAt: new Date().toISOString(), lastUsedAt: '' })
        return HttpResponse.json(
          { id: 'ap-2', name: 'MacBook · IINA', password: 'abcd-efgh-ijkl', createdAt: new Date().toISOString() },
          { status: 201 },
        )
      }),
      http.delete('/api/app-passwords/:id', ({ params }) => {
        revoked = String(params.id)
        passwords.splice(
          passwords.findIndex((item) => item.id === params.id),
          1,
        )
        return new HttpResponse(null, { status: 204 })
      }),
      http.get('/api/me/player-preferences', () => HttpResponse.json({ defaultPlayer: 'web' })),
      http.put('/api/me/player-preferences', async ({ request }) => {
        const body = (await request.json()) as { defaultPlayer: string }
        defaultPlayer = body
        return HttpResponse.json(body)
      }),
    )
    serveAccount()
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    renderApp('/settings', { role: 'user' })

    const players = await screen.findByRole('region', { name: 'Players' })
    const address = within(players).getByLabelText('Server address')
    expect(address).toHaveValue(`${window.location.origin}/jellyfin`)
    fireEvent.click(within(address.parentElement as HTMLElement).getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/jellyfin`))

    expect(await within(players).findByText('Living room · Infuse')).toBeInTheDocument()
    expect(within(players).getByText('Used 3 days ago')).toBeInTheDocument()

    fireEvent.click(within(players).getByRole('button', { name: 'New' }))
    const dialog = await screen.findByRole('dialog', { name: 'New app password' })
    fireEvent.change(within(dialog).getByLabelText('App password name'), { target: { value: 'MacBook · IINA' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate app password' }))
    const shown = await screen.findByRole('dialog', { name: /MacBook · IINA/ })
    expect(within(shown).getByLabelText('App passwords')).toHaveValue('abcd-efgh-ijkl')
    expect(created).toEqual({ name: 'MacBook · IINA' })
    fireEvent.click(within(shown).getByRole('button', { name: 'Done' }))
    expect(await within(players).findByText('MacBook · IINA')).toBeInTheDocument()

    const living = within(players).getByText('Living room · Infuse').closest('div')?.parentElement as HTMLElement
    fireEvent.click(within(living).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(revoked).toBe('ap-1'))
    await waitFor(() => expect(within(players).queryByText('Living room · Infuse')).toBeNull())

    const stremio = within(players).getByLabelText('Addon URL')
    await waitFor(() => expect(stremio).toHaveValue(stremioLink('first').manifestUrl))
    fireEvent.click(within(stremio.parentElement as HTMLElement).getByRole('button', { name: 'Copy' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(stremioLink('first').manifestUrl))

    const player = within(players).getByRole('group', { name: 'Default player on the web' })
    await waitFor(() => expect(within(player).getByRole('radio', { name: 'Browser' })).toBeChecked())
    fireEvent.click(within(player).getByRole('radio', { name: 'IINA' }))
    await waitFor(() => expect(defaultPlayer).toEqual({ defaultPlayer: 'iina' }))
  })
})

function stremioLink(token: string) {
  return {
    manifestUrl: `https://airkino.test/stremio/${token}/manifest.json`,
    installUrl: `stremio://airkino.test/stremio/${token}/manifest.json`,
  }
}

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
