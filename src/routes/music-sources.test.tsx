import type { MusicSourceSummary } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const netease: MusicSourceSummary = {
  id: '0190a5e0-0000-7000-8000-000000000001',
  platform: 'netease',
  externalAccountId: '7',
  displayName: 'Household VIP',
  avatarUrl: null,
  status: 'connected',
  enabled: true,
  priority: 1,
  healthMessage: null,
  healthCheckedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
}

function serveSources(initial: MusicSourceSummary[]) {
  let items = [...initial]
  const patches: unknown[] = []
  const signIns: unknown[] = []
  server.use(
    http.get('/api/indexers', () => HttpResponse.json({ items: [] })),
    http.get('/api/indexer-activity', () => HttpResponse.json({ items: [] })),
    http.get('/api/music-sources', () => HttpResponse.json({ items })),
    http.get('/api/music-source-platforms', () =>
      HttpResponse.json({ items: [{ platform: 'netease', authModes: ['qr', 'sms'] }] }),
    ),
    http.patch('/api/music-sources/:id', async ({ params, request }) => {
      const patch = (await request.json()) as Partial<MusicSourceSummary>
      patches.push(patch)
      items = items.map((item) => (item.id === params.id ? { ...item, ...patch } : item))
      return HttpResponse.json(items.find((item) => item.id === params.id))
    }),
    http.delete('/api/music-sources/:id', ({ params }) => {
      items = items.filter((item) => item.id !== params.id)
      return new HttpResponse(null, { status: 204 })
    }),
    http.post('/api/music-source-sign-ins', async ({ request }) => {
      signIns.push(await request.json())
      return HttpResponse.json(
        {
          id: '0190a5e0-0000-7000-8000-0000000000aa',
          kind: 'netease',
          method: 'qr',
          status: 'pending',
          challenge: {
            type: 'qr',
            url: 'https://music.163.com/login?codekey=abc',
            purpose: 'login',
            progress: 'waiting_scan',
            expiresAt: '2099-01-01T00:00:00.000Z',
          },
          expiresAt: '2099-01-01T00:00:00.000Z',
          source: null,
          links: {},
        },
        { status: 201 },
      )
    }),
    // The administrator scans the code: the sign-in connects and the source is listed.
    http.get('/api/music-source-sign-ins/:id', () => {
      items = [netease]
      return HttpResponse.json({
        id: '0190a5e0-0000-7000-8000-0000000000aa',
        kind: 'netease',
        method: 'qr',
        status: 'connected',
        challenge: null,
        expiresAt: '2099-01-01T00:00:00.000Z',
        source: netease,
        links: {},
      })
    }),
  )
  return { patches, signIns }
}

describe('Music sources [spec: music/sources-admin]', () => {
  it('signs NetEase in as the instance music source, next to the indexers, with the sharing note', async () => {
    const served = serveSources([])
    renderApp('/admin/indexers?tab=sources')

    expect(await screen.findByText(/One paid account signed in here fetches songs for every member/)).toBeVisible()
    expect(screen.getByText(/terms usually limit sharing an account/)).toBeVisible()
    expect(await screen.findByText('No music sources yet')).toBeVisible()

    fireEvent.click(screen.getAllByRole('button', { name: 'Add music source' })[0] as HTMLElement)
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(await within(dialog).findByRole('button', { name: /Netease Cloud Music/ }))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Generate login QR code' }))

    await waitFor(() => expect(served.signIns).toEqual([{ platform: 'netease', method: 'qr', input: {} }]))
    const row = await screen.findByRole('region', { name: 'Netease Cloud Music' }, { timeout: 5_000 })
    expect(within(row).getByText('Household VIP')).toBeVisible()
    expect(within(row).getByText('Working')).toBeVisible()
    expect(within(row).getByLabelText('Priority')).toHaveValue(1)
    expect(within(row).getByRole('switch', { name: 'Use Netease Cloud Music' })).toBeChecked()
  })

  it('turns a source off, reorders it, shows one that must be signed in again, and removes it', async () => {
    const served = serveSources([
      { ...netease, status: 'reauth_required', healthMessage: 'The sign-in no longer works.' },
    ])
    renderApp('/admin/indexers?tab=sources')

    const row = await screen.findByRole('region', { name: 'Netease Cloud Music' })
    expect(within(row).getByText('Sign in again', { selector: 'span' })).toBeVisible()
    expect(within(row).getByText(/The sign-in expired/)).toBeVisible()
    expect(within(row).getByRole('button', { name: 'Sign in again' })).toBeVisible()

    fireEvent.click(within(row).getByRole('switch', { name: 'Use Netease Cloud Music' }))
    await waitFor(() => expect(served.patches).toContainEqual({ enabled: false }))
    const priority = within(row).getByLabelText('Priority')
    fireEvent.change(priority, { target: { value: '3' } })
    fireEvent.blur(priority)
    await waitFor(() => expect(served.patches).toContainEqual({ priority: 3 }))

    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }))
    const confirm = await screen.findByRole('dialog')
    fireEvent.click(within(confirm).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('No music sources yet')).toBeVisible()
  })

  it('is not offered to a member who is not an administrator', async () => {
    serveSources([netease])
    renderApp('/admin/indexers?tab=sources', { role: 'user' })
    await waitFor(() => expect(screen.queryByText('Household VIP')).not.toBeInTheDocument())
    expect(screen.queryByText('Music sources')).not.toBeInTheDocument()
  })
})
