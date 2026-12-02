import type { DownloaderJoinCode, DownloaderSummary } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { buildNodeDockerRunCommand } from './downloaders'

const agentSummary: DownloaderSummary = {
  id: '11111111-1111-7111-8111-111111111111',
  description: 'Home NAS Agent',
  kind: 'airkino_agent',
  supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
  endpoint: '',
  enabled: true,
  healthStatus: 'offline',
  healthMessage: null,
  healthCheckedAt: null,
  node: null,
  usesLegacyToken: false,
  createdAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
}

const joinCode: DownloaderJoinCode = {
  joinCode: 'akj_new_join_code_value',
  instanceUrl: 'https://airkino.example.com',
  expiresAt: '2026-12-01T00:00:00.000Z',
}

const hostedSummary: DownloaderSummary = {
  ...agentSummary,
  id: '22222222-2222-7222-8222-222222222222',
  description: 'Hosted download',
  kind: 'airkino_cloud',
  healthStatus: 'online',
  attachment: { attachmentId: 'att_1', status: 'joined' },
  node: {
    keyThumbprint: 'official-node-key',
    nodeName: 'official-1',
    joinedAt: '2026-12-01T00:00:00.000Z',
    agentVersion: '0.4.0',
    platform: null,
    lastSeenAt: null,
  },
}

describe('DownloadersPage', () => {
  it('shows the license and the hosted downloader read-only, and refreshes the license [spec: hosted/provision-from-license]', async () => {
    let synced = false
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: [hostedSummary, agentSummary] })),
      http.get('/api/license', () =>
        HttpResponse.json({ configured: true, instanceId: 'ins_1', syncedAt: '2026-12-01T00:00:00.000Z' }),
      ),
      http.post('/api/license/syncs', () => {
        synced = true
        return HttpResponse.json({
          configured: true,
          instanceId: 'ins_1',
          license: { id: 'lic_1', edition: 'plus', status: 'active', entitlements: ['hosted_download'], limits: {} },
          syncedAt: new Date().toISOString(),
        })
      }),
    )
    renderApp('/admin/downloaders')

    const card = (await screen.findByText('No license')).closest<HTMLElement>('[data-slot="card"]')
    if (!card) throw new Error('Expected the license card.')
    expect(within(card).getByText(/^Synced /)).toBeInTheDocument()
    fireEvent.click(within(card).getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(synced).toBe(true))
    expect(await within(card).findByText('plus')).toBeInTheDocument()
    expect(within(card).getByText('Hosted download')).toBeInTheDocument()

    fireEvent.click(await screen.findByText('Hosted download', { selector: '[data-slot="card-title"]' }))
    const sheet = await screen.findByRole('dialog', { name: 'Hosted download' })
    expect(within(sheet).getByText(/managed by your license/)).toBeInTheDocument()
    expect(within(sheet).getByText('Assigned')).toBeInTheDocument()
    expect(within(sheet).getByText('official-1')).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'Delete downloader' })).not.toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: 'New join code' })).not.toBeInTheDocument()
  })

  it('shows the shared downloaders under a header with their count and opens the Airkino downloader form from it', async () => {
    server.use(http.get('/api/downloaders', () => HttpResponse.json({ items: [agentSummary] })))
    renderApp('/admin/downloaders')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Downloaders' })).closest('header')
    if (!header) throw new Error('Expected the downloaders page header.')
    expect(await within(header).findByText('1')).toBeInTheDocument()
    expect(within(header).getByText('Shared download runners; every user’s downloads run on them')).toBeInTheDocument()
    expect(await screen.findByText('Home NAS Agent')).toBeInTheDocument()

    fireEvent.click(within(header).getByRole('button', { name: 'Add downloader' }))

    expect(await screen.findByText(/A download node runs the Airkino downloader/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('adds an Airkino downloader and shows the join token, docker command and join command [spec: downloads/only-airkino-downloader]', async () => {
    let created: unknown = null
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: created ? [agentSummary] : [] })),
      http.post('/api/downloaders', async ({ request }) => {
        created = await request.json()
        return HttpResponse.json(agentSummary, { status: 201 })
      }),
      http.post(`/api/downloaders/${agentSummary.id}/join-codes`, () => HttpResponse.json(joinCode, { status: 201 })),
    )
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    renderApp('/admin/downloaders')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Downloaders' })).closest('header')
    if (!header) throw new Error('Expected the downloaders page header.')
    fireEvent.click(within(header).getByRole('button', { name: 'Add downloader' }))
    const form = (await screen.findByText(/A download node runs the Airkino downloader/)).closest('form')
    if (!form) throw new Error('Expected the downloader form.')
    fireEvent.change(within(form).getByPlaceholderText('e.g. Home NAS'), {
      target: { value: 'Home NAS Agent' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Add downloader' }))

    const sheet = await screen.findByRole('dialog', { name: 'Edit downloader' })
    expect(await within(sheet).findByLabelText('Join token')).toHaveValue(
      'https://airkino.example.com#akj_new_join_code_value',
    )
    expect(
      within(sheet).getByText(/AIRKINO_JOIN='https:\/\/airkino\.example\.com#akj_new_join_code_value'/),
    ).toBeInTheDocument()
    expect(
      within(sheet).getByText("airkino-downloader join 'https://airkino.example.com' 'akj_new_join_code_value'"),
    ).toBeInTheDocument()
    expect(within(sheet).getByText('No node has joined yet.')).toBeInTheDocument()
    expect(created).toEqual({
      description: 'Home NAS Agent',
      kind: 'airkino_agent',
      endpoint: '',
      credentials: {},
      options: {},
      enabled: true,
    })

    fireEvent.click(within(sheet).getAllByRole('button', { name: 'Copy command' })[0] as HTMLElement)
    expect(writeText).toHaveBeenCalledWith(
      buildNodeDockerRunCommand('https://airkino.example.com#akj_new_join_code_value'),
    )
  })

  it('shows the node that joined a downloader and gives it a new join code', async () => {
    const joined: DownloaderSummary = {
      ...agentSummary,
      node: {
        keyThumbprint: 'nodeKeyThumbprint0123456789abcdefghijklmnop',
        nodeName: 'nas',
        joinedAt: '2026-11-30T00:00:00.000Z',
        agentVersion: '0.3.0',
        platform: null,
        lastSeenAt: null,
      },
    }
    let issued = 0
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: [joined] })),
      http.post(`/api/downloaders/${agentSummary.id}/join-codes`, () => {
        issued += 1
        return HttpResponse.json(joinCode, { status: 201 })
      }),
    )
    renderApp('/admin/downloaders')

    expect(await screen.findByText('Node: nas')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Home NAS Agent'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit downloader' })
    const node = within(sheet).getByLabelText('Joined node')
    expect(within(node).getByText('nas')).toBeInTheDocument()
    expect(within(node).getByText('0.3.0')).toBeInTheDocument()
    expect(within(node).getByText(/nodeKeyThumbprint0123456789/)).toBeInTheDocument()
    expect(within(sheet).queryByLabelText('Join token')).not.toBeInTheDocument()

    fireEvent.click(within(sheet).getByRole('button', { name: 'New join code' }))
    expect(await within(sheet).findByLabelText('Join token')).toHaveValue(
      'https://airkino.example.com#akj_new_join_code_value',
    )
    expect(issued).toBe(1)
  })

  it('marks a downloader whose agent still uses a legacy token as needing an agent update [spec: nodes/legacy-agent-migration]', async () => {
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: [{ ...agentSummary, usesLegacyToken: true }] })),
    )
    renderApp('/admin/downloaders')

    expect(await screen.findByText('Agent update needed')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Home NAS Agent'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit downloader' })
    expect(within(sheet).getByText(/still uses a legacy connection token/)).toBeInTheDocument()
  })

  it('does not mark a downloader without a legacy token as needing an agent update', async () => {
    server.use(http.get('/api/downloaders', () => HttpResponse.json({ items: [agentSummary] })))
    renderApp('/admin/downloaders')

    expect(await screen.findByText('Home NAS Agent')).toBeInTheDocument()
    expect(screen.queryByText('Agent update needed')).not.toBeInTheDocument()
  })

  it('edits a downloader by name and state only, and asks before deleting it [spec: downloads/only-airkino-downloader]', async () => {
    let patched: unknown = null
    let deleted = false
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: deleted ? [] : [agentSummary] })),
      http.patch(`/api/downloaders/${agentSummary.id}`, async ({ request }) => {
        patched = await request.json()
        return HttpResponse.json({ ...agentSummary, enabled: false })
      }),
      http.delete(`/api/downloaders/${agentSummary.id}`, () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderApp('/admin/downloaders')

    fireEvent.click(await screen.findByText('Home NAS Agent'))
    const sheet = await screen.findByRole('dialog', { name: 'Edit downloader' })
    expect(within(sheet).queryByText(/target folder/i)).not.toBeInTheDocument()
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Enabled' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patched).toEqual({ description: 'Home NAS Agent', enabled: false }))

    fireEvent.click(await screen.findByText('Home NAS Agent'))
    fireEvent.click(
      within(await screen.findByRole('dialog', { name: 'Edit downloader' })).getByRole('button', {
        name: 'Delete downloader',
      }),
    )
    expect(deleted).toBe(false)
    const confirm = await screen.findByRole('dialog', { name: 'Delete this downloader?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete downloader' }))
    await waitFor(() => expect(deleted).toBe(true))
  })
})
