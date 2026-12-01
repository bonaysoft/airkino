import type { AppRuntimeConfig, MediaSourceSummary } from '@shared/types'
import { fireEvent, screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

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

    renderApp('/admin/media-sources')

    expect(await screen.findByText('Custom TMDB')).toBeInTheDocument()
    expect(screen.getByText(/airkino-cloud/i)).toBeInTheDocument()
  })

  it('opens the create flow from the header primary action [spec: navigation/admin-actions]', async () => {
    server.use(
      http.get('/api/config', () => HttpResponse.json(runtimeConfig)),
      http.get('/api/media-sources', () => HttpResponse.json({ items: [sampleSource] })),
    )
    renderApp('/admin/media-sources')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Media sources' })).closest('header')
    if (!header) throw new Error('Expected the media sources page header.')
    fireEvent.click(within(header).getByRole('button', { name: 'Add media source' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Add media source' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Add media source' })).toBeInTheDocument()
  })
})
