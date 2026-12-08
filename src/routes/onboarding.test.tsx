import type { OnboardingStatus } from '@shared/types/views'
import { fireEvent, screen } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

function onboardingStatus(overrides: Partial<OnboardingStatus> = {}): OnboardingStatus {
  return {
    required: true,
    complete: false,
    steps: {
      downloader: { done: false, hosted: false, selfHostedCount: 0 },
      indexer: { done: false, count: 0 },
      storage: { done: false, count: 0, healthyCount: 0 },
      metadata: { done: true, configuredCount: 2 },
      members: { done: false, count: 1 },
    },
    ...overrides,
  }
}

describe('OnboardingPage', () => {
  it('offers official hosted download via cloud account first and lets the admin switch to self-hosted [spec: instance/onboarding-downloader-prefers-hosted]', async () => {
    server.use(
      http.get('/api/onboarding', () => HttpResponse.json(onboardingStatus())),
      http.get('/api/edition', () =>
        HttpResponse.json({
          edition: 'community',
          usage: [],
          account: null,
          manageUrl: null,
          proPurchaseUrl: null,
          hostedPurchaseUrl: null,
          license: null,
          hostedDownload: {
            period: '2026-12',
            resetsAt: '2027-01-01T00:00:00Z',
            downloadedBytes: 0,
            uploadedBytes: 0,
            usedBytes: 0,
            available: false,
            allowanceBytes: null,
            concurrentTasks: null,
            refusal: null,
            failure: null,
          },
        }),
      ),
      http.get('/api/downloaders', () => HttpResponse.json({ items: [] })),
    )

    renderApp('/onboarding', { role: 'admin' })

    const hostedButton = await screen.findByRole('button', { name: /Official hosted downloader/i })
    const selfHostedButton = screen.getByRole('button', { name: /Self-hosted downloader/i })
    expect(hostedButton).toHaveAttribute('aria-pressed', 'true')
    expect(selfHostedButton).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Connect cloud account' })).toBeVisible()

    fireEvent.click(selfHostedButton)
    expect(selfHostedButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Add node' })).toBeVisible()
  })

  it('shows a reopen onboarding prompt on Admin Overview until setup is complete [spec: instance/onboarding-reopen-from-admin]', async () => {
    server.use(
      http.get('/api/onboarding', () =>
        HttpResponse.json(
          onboardingStatus({
            required: false,
            complete: false,
            steps: {
              downloader: { done: true, hosted: true, selfHostedCount: 0 },
              indexer: { done: true, count: 1 },
              storage: { done: false, count: 0, healthyCount: 0 },
              metadata: { done: true, configuredCount: 2 },
              members: { done: false, count: 1 },
            },
          }),
        ),
      ),
      http.get('/api/config', () =>
        HttpResponse.json({
          tmdb: { connection: 'proxy', proxyAvailable: true, configured: true, language: 'en-US' },
          musicbrainz: { connection: 'proxy', proxyAvailable: true, configured: true },
          openlibrary: { connection: 'direct', proxyAvailable: false, configured: true },
        }),
      ),
      http.get('/api/media-sources', () => HttpResponse.json({ items: [] })),
      http.get('/api/indexers', () => HttpResponse.json({ items: [] })),
      http.get('/api/downloaders', () => HttpResponse.json({ items: [] })),
      http.get('/api/storages', () => HttpResponse.json({ items: [] })),
      http.get('/api/storage-usage', () =>
        HttpResponse.json({ storages: [], library: { movies: 0, series: 0, episodes: 0 } }),
      ),
      http.get('/api/members', () => HttpResponse.json({ items: [] })),
      http.get('/api/storage-scans', () => HttpResponse.json({ items: [] })),
      http.get('/api/node-tasks', () => HttpResponse.json({ items: [], pagination: { total: 0 } })),
    )

    renderApp('/admin', { role: 'admin' })

    const link = await screen.findByRole('link', { name: 'Continue setup' })
    expect(link).toHaveAttribute('href', '/onboarding')
  })
})
