import type {
  AppRuntimeConfig,
  MediaSourceSummary,
  MetadataAddon,
  MetadataPreferences,
  MetadataSample,
} from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const tmdbSource: MediaSourceSummary = {
  id: 'media-source-1',
  description: 'TMDB',
  kind: 'tmdb',
  mode: 'managed',
  enabled: true,
  healthStatus: 'unknown',
  healthMessage: null,
  healthCheckedAt: null,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

const runtimeConfig: AppRuntimeConfig = {
  tmdb: { mode: 'managed', managedAvailable: true, configured: true, language: 'en-US' },
  musicbrainz: { mode: 'custom', managedAvailable: false, configured: true },
  openlibrary: { mode: 'custom', managedAvailable: false, configured: true },
}

const addons: MetadataAddon[] = [
  { id: 'omdb', enabled: false, requiresKey: true, keyHint: null, updatedAt: null },
  { id: 'fanart', enabled: false, requiresKey: true, keyHint: null, updatedAt: null },
  { id: 'bangumi', enabled: true, requiresKey: false, keyHint: null, updatedAt: null },
]

const preferences: MetadataPreferences = {
  language: null,
  localizedArtwork: true,
  refreshInterval: 'weekly',
  lastRefreshedAt: null,
  refreshRequestedAt: null,
}

function sampleFor(provider: string): MetadataSample {
  return {
    ok: true,
    provider: provider as MetadataSample['provider'],
    title: `${provider} sample`,
    subtitle: null,
    imageUrl: null,
    imageShape: 'poster',
    mode: 'managed',
    language: 'en-US',
    latencyMs: 120,
  }
}

function useSourcesApi(overrides: { config?: AppRuntimeConfig; samples?: (provider: string) => MetadataSample } = {}) {
  let config = overrides.config ?? runtimeConfig
  const patches: unknown[] = []
  server.use(
    http.get('/api/config', () => HttpResponse.json(config)),
    http.get('/api/media-sources', () => HttpResponse.json({ items: [tmdbSource] })),
    http.get('/api/media-sources/:id', () => HttpResponse.json({ ...tmdbSource, credentials: {}, options: {} })),
    http.patch('/api/media-sources/:id', async ({ request }) => {
      const body = (await request.json()) as { mode: 'managed' | 'custom' }
      patches.push(body)
      config = { ...config, tmdb: { ...config.tmdb, mode: body.mode } }
      return HttpResponse.json({ ...tmdbSource, mode: body.mode })
    }),
    http.get('/api/metadata/addons', () => HttpResponse.json({ items: addons })),
    http.get('/api/metadata/samples/:provider', ({ params }) =>
      HttpResponse.json((overrides.samples ?? sampleFor)(String(params.provider))),
    ),
    http.get('/api/metadata/preferences', () => HttpResponse.json(preferences)),
  )
  return { patches }
}

describe('MediaSourcesPage', () => {
  it('offers the official mode only for providers the cloud lists [spec: admin/metadata-source-official-only-listed]', async () => {
    useSourcesApi()
    renderApp('/admin/media-sources')

    const tmdb = await screen.findByRole('article', { name: 'TMDB' })
    await waitFor(() => expect(within(tmdb).getByRole('button', { name: 'Official' })).toBeEnabled())
    const musicbrainz = screen.getByRole('article', { name: 'MusicBrainz' })
    expect(within(musicbrainz).getByRole('button', { name: 'Official' })).toBeDisabled()
    expect(within(musicbrainz).getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true')
    expect(
      within(screen.getByRole('article', { name: 'Open Library' })).getByRole('button', { name: 'Official' }),
    ).toBeDisabled()
  })

  it('reads a sample through each source and reads it again after the mode changes, showing why a read failed [spec: admin/metadata-source-sample]', async () => {
    let reads = 0
    const { patches } = useSourcesApi({
      samples: (provider) => {
        if (provider !== 'tmdb') return sampleFor(provider)
        reads += 1
        return reads === 1
          ? sampleFor('tmdb')
          : { ok: false, provider: 'tmdb', message: 'TMDB API key is missing.', latencyMs: 3 }
      },
    })
    renderApp('/admin/media-sources')

    const tmdb = await screen.findByRole('article', { name: 'TMDB' })
    expect(await within(tmdb).findByText('tmdb sample')).toBeInTheDocument()
    expect(within(tmdb).getByText(/Just read from the official source · English · 120 ms/)).toBeInTheDocument()

    fireEvent.click(within(tmdb).getByRole('button', { name: 'Custom' }))
    expect(await within(tmdb).findByText('TMDB API key is missing.')).toBeInTheDocument()
    expect(within(tmdb).getByText('Failing')).toBeInTheDocument()
    expect(patches).toEqual([expect.objectContaining({ kind: 'tmdb', mode: 'custom', options: { mode: 'custom' } })])
    expect(within(tmdb).getByText('TMDB API key')).toBeInTheDocument()
  })

  it("shows Bangumi's score under its sample", async () => {
    useSourcesApi({
      samples: (provider) =>
        provider === 'bangumi'
          ? { ...sampleFor('bangumi'), title: 'Frieren', subtitle: '8.5', mode: null, language: null }
          : sampleFor(provider),
    })
    renderApp('/admin/media-sources')

    const bangumi = await screen.findByRole('article', { name: 'Bangumi' })
    expect(await within(bangumi).findByText('Frieren')).toBeInTheDocument()
    expect(within(bangumi).getByText('Bangumi score 8.5 · 120 ms')).toBeInTheDocument()
  })

  it('stores an extra source key and turns it on', async () => {
    useSourcesApi()
    const saved: unknown[] = []
    server.use(
      http.patch('/api/metadata/addons/:id', async ({ request, params }) => {
        saved.push({ id: params.id, ...((await request.json()) as object) })
        return HttpResponse.json({ ...addons[0], enabled: true, keyHint: 'cdef' })
      }),
    )
    renderApp('/admin/media-sources')

    const omdb = await screen.findByRole('article', { name: 'OMDb' })
    const input = await within(omdb).findByPlaceholderText('Paste an API key')
    expect(within(omdb).getByText('Off')).toBeInTheDocument()
    expect(within(omdb).getByRole('switch', { name: 'Turn on OMDb' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.change(input, { target: { value: 'abcdef' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(saved).toEqual([{ id: 'omdb', apiKey: 'abcdef', enabled: true }]))
  })

  it('saves the display language and refresh interval on the Preferences tab', async () => {
    useSourcesApi()
    const patches: unknown[] = []
    server.use(
      http.patch('/api/metadata/preferences', async ({ request }) => {
        const body = (await request.json()) as Partial<MetadataPreferences>
        patches.push(body)
        return HttpResponse.json({ ...preferences, ...body })
      }),
    )
    renderApp('/admin/media-sources?tab=pref')

    expect(await screen.findByText('Not set: each member sees their own interface language.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(screen.getByRole('button', { name: 'Monthly' }))
    await waitFor(() => expect(patches).toEqual([{ language: 'en-US' }, { refreshInterval: 'monthly' }]))
    expect(screen.getByRole('link', { name: 'Preferences' })).toHaveAttribute('aria-current', 'page')
  })
})
