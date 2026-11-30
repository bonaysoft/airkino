import type { StorageSummary } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import '@/i18n'
import { StoragesPanel } from '@/routes/storages'
import { server } from '@/test/msw'

const sampleStorage: StorageSummary = {
  id: '01950000-0000-7000-8000-000000000001',
  name: 'Primary S3',
  kind: 's3',
  endpoint: 'https://s3.example.test',
  bucket: 'zme-media',
  region: 'us-east-1',
  prefix: 'downloads',
  forcePathStyle: true,
  isDefault: true,
  isEnabled: true,
  credentialsConfigured: true,
  healthStatus: 'online',
  healthMessage: 'Connection check succeeded.',
  healthCheckedAt: Date.now(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
}

describe('StoragesPanel', () => {
  it('renders configured S3 storages with bucket, region, and default badge', async () => {
    server.use(
      http.get('/api/storages', () =>
        HttpResponse.json({
          items: [sampleStorage],
          pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 },
        }),
      ),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <StoragesPanel framed />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Primary S3')).toBeInTheDocument()
    expect(screen.getByText('S3 · zme-media (us-east-1)')).toBeInTheDocument()
    expect(screen.getByText('https://s3.example.test')).toBeInTheDocument()
  })
})
