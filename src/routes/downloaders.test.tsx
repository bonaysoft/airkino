import type { DownloaderDetails, DownloaderSummary, DownloaderTokenCreated } from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { buildAgentDockerRunCommand } from './downloaders'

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
  createdAt: '2026-11-30T00:00:00.000Z',
  updatedAt: '2026-11-30T00:00:00.000Z',
}

describe('DownloadersPage', () => {
  it('shows the shared downloaders under a header with their count and opens the Airkino downloader form from it', async () => {
    server.use(http.get('/api/downloaders', () => HttpResponse.json({ items: [agentSummary] })))
    renderApp('/admin/downloaders')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Downloaders' })).closest('header')
    if (!header) throw new Error('Expected the downloaders page header.')
    expect(await within(header).findByText('1')).toBeInTheDocument()
    expect(within(header).getByText('Shared download runners; every user’s downloads run on them')).toBeInTheDocument()
    expect(await screen.findByText('Home NAS Agent')).toBeInTheDocument()

    fireEvent.click(within(header).getByRole('button', { name: 'Add downloader' }))

    expect(await screen.findByText(/Airkino Agent runs the Airkino downloader/)).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('adds an Airkino downloader and shows the agent token it was issued [spec: downloads/only-airkino-downloader]', async () => {
    const issued: DownloaderTokenCreated = {
      id: 'tok-new',
      downloaderId: agentSummary.id,
      token: 'airkino_agt_new_token_value',
      tokenPrefix: 'airkino_agt_new',
      sessionUrl: `wss://airkino.example.com/api/downloaders/${agentSummary.id}/session`,
      createdAt: '2026-11-30T00:00:00.000Z',
    }
    let created: unknown = null
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: created ? [agentSummary] : [] })),
      http.post('/api/downloaders', async ({ request }) => {
        created = await request.json()
        return HttpResponse.json(agentSummary, { status: 201 })
      }),
      http.get(`/api/downloaders/${agentSummary.id}`, () =>
        HttpResponse.json({ ...agentSummary, options: {}, configuredCredentials: [] }),
      ),
      http.post(`/api/downloaders/${agentSummary.id}/tokens`, () => HttpResponse.json(issued, { status: 201 })),
    )
    renderApp('/admin/downloaders')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Downloaders' })).closest('header')
    if (!header) throw new Error('Expected the downloaders page header.')
    fireEvent.click(within(header).getByRole('button', { name: 'Add downloader' }))
    const form = (await screen.findByText(/Airkino Agent runs the Airkino downloader/)).closest('form')
    if (!form) throw new Error('Expected the downloader form.')
    fireEvent.change(within(form).getByPlaceholderText('Optional, useful when you have several downloaders'), {
      target: { value: 'Home NAS Agent' },
    })
    fireEvent.click(within(form).getByRole('button', { name: 'Add downloader' }))

    await waitFor(() => expect(screen.getAllByText(/airkino_agt_new_token_value/).length).toBeGreaterThanOrEqual(2))
    expect(created).toEqual({
      description: 'Home NAS Agent',
      kind: 'airkino_agent',
      endpoint: '',
      credentials: {},
      options: {},
      enabled: true,
    })
  })

  it('displays and copies a docker run command for airkino_agent with issued UPSTREAM_URL and AGENT_TOKEN', async () => {
    const details: DownloaderDetails = { ...agentSummary, options: {}, configuredCredentials: [] }
    const issued: DownloaderTokenCreated = {
      id: 'tok-1',
      downloaderId: agentSummary.id,
      token: 'airkino_agt_secret_token_value',
      tokenPrefix: 'airkino_agt_sec',
      sessionUrl: `wss://airkino.example.com/api/downloaders/${agentSummary.id}/session`,
      createdAt: '2026-11-30T00:00:00.000Z',
    }
    server.use(
      http.get('/api/downloaders', () => HttpResponse.json({ items: [agentSummary] })),
      http.get(`/api/downloaders/${agentSummary.id}`, () => HttpResponse.json(details)),
      http.post(`/api/downloaders/${agentSummary.id}/tokens`, () => HttpResponse.json(issued, { status: 201 })),
    )

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    renderApp('/admin/downloaders')

    fireEvent.click(await screen.findByText('Home NAS Agent'))

    await waitFor(() => {
      expect(screen.getByText('Docker quick start')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Issue token' }))

    const expectedCommand = buildAgentDockerRunCommand(
      `wss://airkino.example.com/api/downloaders/${agentSummary.id}/session`,
      'airkino_agt_secret_token_value',
    )

    await waitFor(() => {
      expect(screen.getAllByText(/airkino_agt_secret_token_value/).length).toBeGreaterThanOrEqual(2)
      expect(screen.getByText(/UPSTREAM_URL='wss:\/\/airkino\.example\.com/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(writeText).toHaveBeenCalledWith(expectedCommand)
  })
})
