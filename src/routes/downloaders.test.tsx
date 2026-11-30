import type { DownloaderDetails, DownloaderSummary, DownloaderTokenCreated } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '@/i18n'
import { buildAgentDockerRunCommand, DownloadersPanel } from './downloaders'

const mockDownloaders = vi.fn<() => DownloaderSummary[]>(() => [])
const mockGetDownloader = vi.fn<(id: string) => Promise<DownloaderDetails>>()
const mockIssueDownloaderToken = vi.fn<(id: string) => Promise<DownloaderTokenCreated>>()

vi.mock('@/hooks/use-downloader-queries', () => ({
  useDownloaders: () => ({ data: mockDownloaders(), error: null, isLoading: false }),
}))

vi.mock('@/lib/api', () => ({
  checkDownloaderHealth: vi.fn(),
  createDownloader: vi.fn(),
  deleteDownloader: vi.fn(),
  getDownloader: (id: string) => mockGetDownloader(id),
  issueDownloaderToken: (id: string) => mockIssueDownloaderToken(id),
  updateDownloader: vi.fn(),
}))

describe('DownloadersPanel', () => {
  beforeEach(() => {
    mockDownloaders.mockReset()
    mockDownloaders.mockReturnValue([])
    mockGetDownloader.mockReset()
    mockIssueDownloaderToken.mockReset()
  })

  it('opens the ZPan form with the current drive API endpoint', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DownloadersPanel />
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Add downloader' }))

    expect(screen.getByDisplayValue('https://drive.zpan.space')).toBeInTheDocument()
  })

  it('displays and copies a docker run command for zme_agent with issued UPSTREAM_URL and AGENT_TOKEN', async () => {
    const agentSummary: DownloaderSummary = {
      id: '11111111-1111-7111-8111-111111111111',
      description: 'Home NAS Agent',
      kind: 'zme_agent',
      supportedSourceTypes: ['magnet', 'torrent_url', 'http'],
      endpoint: '',
      enabled: true,
      healthStatus: 'offline',
      healthMessage: null,
      healthCheckedAt: null,
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
    }
    mockDownloaders.mockReturnValue([agentSummary])
    mockGetDownloader.mockResolvedValue({
      ...agentSummary,
      options: {},
      configuredCredentials: [],
    })
    mockIssueDownloaderToken.mockResolvedValue({
      id: 'tok-1',
      downloaderId: agentSummary.id,
      token: 'zme_agt_secret_token_value',
      tokenPrefix: 'zme_agt_sec',
      sessionUrl: `wss://zme.example.com/api/downloaders/${agentSummary.id}/session`,
      createdAt: '2026-11-30T00:00:00.000Z',
    })

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <DownloadersPanel />
      </QueryClientProvider>,
    )

    fireEvent.click(screen.getByText('Home NAS Agent'))

    await waitFor(() => {
      expect(screen.getByText('Docker quick start')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Issue token' }))

    const expectedCommand = buildAgentDockerRunCommand(
      `wss://zme.example.com/api/downloaders/${agentSummary.id}/session`,
      'zme_agt_secret_token_value',
    )

    await waitFor(() => {
      expect(screen.getAllByText(/zme_agt_secret_token_value/).length).toBeGreaterThanOrEqual(2)
      expect(screen.getByText(/UPSTREAM_URL='wss:\/\/zme\.example\.com/)).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))

    expect(writeText).toHaveBeenCalledWith(expectedCommand)
  })
})
