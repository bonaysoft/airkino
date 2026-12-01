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
  it('shows the shared downloaders under a header with their count and opens the ZPan form from it', async () => {
    server.use(http.get('/api/downloaders', () => HttpResponse.json({ items: [agentSummary] })))
    renderApp('/admin/downloaders')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Downloaders' })).closest('header')
    if (!header) throw new Error('Expected the downloaders page header.')
    expect(await within(header).findByText('1')).toBeInTheDocument()
    expect(within(header).getByText('Shared download runners; every user’s downloads run on them')).toBeInTheDocument()
    expect(await screen.findByText('Home NAS Agent')).toBeInTheDocument()

    fireEvent.click(within(header).getByRole('button', { name: 'Add downloader' }))

    expect(await screen.findByDisplayValue('https://drive.zpan.space')).toBeInTheDocument()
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
