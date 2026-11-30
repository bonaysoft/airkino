import type { AppRuntimeConfig, MediaSourceSummary } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import '@/i18n'
import { MediaSourcesPage } from '@/routes/media-sources'
import { server } from '@/test/msw'

const sampleSource: MediaSourceSummary = {
  id: 'media-source-1',
  description: 'Custom TMDB',
  kind: 'tmdb',
  mode: 'custom',
  enabled: true,
  healthStatus: 'online',
  healthMessage: 'Connection check succeeded.',
  healthCheckedAt: '2026-06-01T00:00:00.000Z',
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

const runtimeConfig: AppRuntimeConfig = {
  tmdb: {
    mode: 'managed',
    managedAvailable: false,
    configured: false,
    language: 'zh-CN',
  },
}

describe('MediaSourcesPage', () => {
  it('reads TMDB runtime mode and availability from /api/config and shows media source mode badges', async () => {
    server.use(
      http.get('/api/config', () => HttpResponse.json(runtimeConfig)),
      http.get('/api/media-sources', () => HttpResponse.json({ items: [sampleSource] })),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <MediaSourcesPage />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Custom TMDB')).toBeInTheDocument()
    expect(screen.getByText(/zme-cloud/i)).toBeInTheDocument()
  })
})
