import type { StorageSummary } from '@shared/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import '@/i18n'
import { StoragesPanel } from '@/routes/storages'
import { server } from '@/test/msw'

const now = Date.now()

const sampleStorages: StorageSummary[] = [
  {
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
    healthCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: '01950000-0000-7000-8000-000000000002',
    name: 'Personal ZPan',
    kind: 'zpan',
    endpoint: 'https://drive.zpan.space',
    bucket: 'default',
    region: 'auto',
    prefix: 'movies',
    forcePathStyle: true,
    isDefault: false,
    isEnabled: true,
    credentialsConfigured: true,
    healthStatus: 'unknown',
    healthMessage: null,
    healthCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: '01950000-0000-7000-8000-000000000003',
    name: 'Archive GDrive',
    kind: 'google_drive',
    endpoint: 'https://www.googleapis.com',
    bucket: 'folder_root',
    region: 'auto',
    prefix: null,
    forcePathStyle: true,
    isDefault: false,
    isEnabled: true,
    credentialsConfigured: true,
    healthStatus: 'online',
    healthMessage: 'Connection check succeeded.',
    healthCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: '01950000-0000-7000-8000-000000000004',
    name: 'Media OneDrive',
    kind: 'onedrive',
    endpoint: 'https://graph.microsoft.com',
    bucket: 'me/drive',
    region: 'auto',
    prefix: 'zme',
    forcePathStyle: true,
    isDefault: false,
    isEnabled: true,
    credentialsConfigured: true,
    healthStatus: 'online',
    healthMessage: 'Connection check succeeded.',
    healthCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  },
]

describe('StoragesPanel', () => {
  it('renders S3, ZPan, Google Drive, and OneDrive storages and probes health', async () => {
    let probedId: string | null = null
    server.use(
      http.get('/api/storages', () =>
        HttpResponse.json({
          items: sampleStorages,
          pagination: { page: 1, pageSize: 50, totalItems: sampleStorages.length, totalPages: 1 },
        }),
      ),
      http.get('/api/storages/:storageId/health', ({ params }) => {
        probedId = String(params.storageId)
        return HttpResponse.json({
          status: 'online',
          message: 'Connection check succeeded.',
          checkedAt: Date.now(),
        })
      }),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <StoragesPanel framed />
      </QueryClientProvider>,
    )

    expect(await screen.findByText('Primary S3')).toBeInTheDocument()
    expect(screen.getByText('S3 · zme-media (us-east-1)')).toBeInTheDocument()
    expect(screen.getByText('Personal ZPan')).toBeInTheDocument()
    expect(screen.getByText('ZPan · /movies')).toBeInTheDocument()
    expect(screen.getByText('Archive GDrive')).toBeInTheDocument()
    expect(screen.getByText('Google Drive · folder_root')).toBeInTheDocument()
    expect(screen.getByText('Media OneDrive')).toBeInTheDocument()
    expect(screen.getByText('OneDrive · me/drive/zme')).toBeInTheDocument()

    const checkButtons = screen.getAllByRole('button', { name: /check connection|测试连接/i })
    fireEvent.click(checkButtons[1]!)
    await waitFor(() => {
      expect(probedId).toBe(sampleStorages[1]!.id)
    })
  })

  it('opens edit sheet with blank credential fields and sends merge-patch with If-Match', async () => {
    let patchMethod = ''
    let patchContentType = ''
    let patchIfMatch = ''
    let patchBody: Record<string, unknown> | null = null
    const target = sampleStorages[1]!

    server.use(
      http.get('/api/storages', () =>
        HttpResponse.json({
          items: [target],
          pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 },
        }),
      ),
      http.get(`/api/storages/${target.id}`, () =>
        HttpResponse.json(target, {
          headers: { ETag: `"storage-${target.id}-${target.updatedAt}"` },
        }),
      ),
      http.patch(`/api/storages/${target.id}`, async ({ request }) => {
        patchMethod = request.method
        patchContentType = request.headers.get('content-type') ?? ''
        patchIfMatch = request.headers.get('if-match') ?? ''
        patchBody = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(
          { ...target, name: String(patchBody.name ?? target.name), updatedAt: target.updatedAt + 1 },
          { headers: { ETag: `"storage-${target.id}-${target.updatedAt + 1}"` } },
        )
      }),
    )

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <StoragesPanel framed />
      </QueryClientProvider>,
    )

    fireEvent.click(await screen.findByText('Personal ZPan'))
    const nameInput = await screen.findByDisplayValue('Personal ZPan')
    const apiKeyInput = screen.getByPlaceholderText(/leave blank|留空/i)
    expect((apiKeyInput as HTMLInputElement).value).toBe('')

    fireEvent.change(nameInput, { target: { value: 'Updated ZPan' } })
    fireEvent.click(screen.getByRole('button', { name: /save changes|保存更改/i }))

    await waitFor(() => {
      expect(patchMethod).toBe('PATCH')
      expect(patchContentType).toContain('application/merge-patch+json')
      expect(patchIfMatch).toBe(`"storage-${target.id}-${target.updatedAt}"`)
      expect(patchBody).toMatchObject({ name: 'Updated ZPan' })
      expect(patchBody).not.toHaveProperty('credentials')
    })
  })
})
