import type { AppRuntimeConfig, MediaSourceSummary } from '@shared/types'
import { fireEvent, screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

async function choose(trigger: HTMLElement, name: string) {
  fireEvent.click(trigger)
  const option = await screen.findByRole('option', { name })
  fireEvent.mouseMove(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}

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
    language: 'en-US',
  },
  musicbrainz: { mode: 'custom', managedAvailable: false, configured: true },
}

describe('MediaSourcesPage', () => {
  it('reads TMDB runtime mode and availability from /api/config and shows media source mode badges', async () => {
    server.use(
      http.get('/api/config', () => HttpResponse.json(runtimeConfig)),
      http.get('/api/media-sources', () => HttpResponse.json({ items: [sampleSource] })),
    )

    renderApp('/admin/media-sources')

    expect(await screen.findByText('Custom TMDB')).toBeInTheDocument()
    expect(screen.getByText('TMDB runtime status')).toBeInTheDocument()
    expect(screen.getByText('MusicBrainz runtime status')).toBeInTheDocument()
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

  it('offers the official mode only for providers the cloud lists [spec: admin/metadata-source-official-only-listed]', async () => {
    const created: unknown[] = []
    server.use(
      http.get('/api/config', () =>
        HttpResponse.json({
          ...runtimeConfig,
          tmdb: { ...runtimeConfig.tmdb, managedAvailable: true, configured: true },
        } satisfies AppRuntimeConfig),
      ),
      http.get('/api/media-sources', () => HttpResponse.json({ items: [] })),
      http.post('/api/media-sources', async ({ request }) => {
        created.push(await request.json())
        return HttpResponse.json({ ...sampleSource, kind: 'musicbrainz' }, { status: 201 })
      }),
    )
    renderApp('/admin/media-sources')

    await screen.findByText('TMDB runtime status')
    fireEvent.click(screen.getByRole('button', { name: 'Add media source' }))
    const dialog = await screen.findByRole('dialog')
    const modeTrigger = within(dialog).getByRole('combobox', { name: 'Source mode' })
    expect(modeTrigger).toHaveTextContent('Official (Airkino Cloud)')
    fireEvent.click(modeTrigger)
    expect(await screen.findByRole('option', { name: 'Official (Airkino Cloud)' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Your own configuration' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })

    // The cloud does not list MusicBrainz, so it offers only the custom mode.
    await choose(within(dialog).getByRole('combobox', { name: 'Type' }), 'MusicBrainz')
    expect(within(dialog).getByRole('combobox', { name: 'Source mode' })).toHaveTextContent('Your own configuration')
    fireEvent.click(within(dialog).getByRole('combobox', { name: 'Source mode' }))
    expect(await screen.findByRole('option', { name: 'Your own configuration' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Official (Airkino Cloud)' })).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' })
    expect(within(dialog).queryByText('API Key')).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Add media source' }))
    await screen.findByText('Media source created')
    expect(created).toEqual([
      expect.objectContaining({ kind: 'musicbrainz', mode: 'custom', credentials: {}, options: { mode: 'custom' } }),
    ])
  })
})
