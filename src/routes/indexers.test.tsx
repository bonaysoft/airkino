import { DEFAULT_FULFILMENT_RULES, type FulfilmentRules } from '@shared/fulfilment-rules'
import {
  BUILTIN_KNABEN_INDEXER_ID,
  DEFAULT_KNABEN_ENDPOINT,
  type IndexerActivity,
  type IndexerSearchItem,
  type IndexerSummary,
  type NeverGetEntry,
} from '@shared/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const builtinKnaben: IndexerSummary = {
  id: BUILTIN_KNABEN_INDEXER_ID,
  description: 'Built-in Knaben public torrent search',
  kind: 'knaben',
  endpoint: DEFAULT_KNABEN_ENDPOINT,
  enabled: true,
  builtIn: true,
  healthStatus: 'online',
  healthMessage: null,
  healthCheckedAt: null,
  priority: 1,
  mediaKinds: ['video', 'music', 'book'],
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
}

const prowlarr: IndexerSummary = {
  ...builtinKnaben,
  id: 'prowlarr-1',
  description: 'Private trackers',
  kind: 'prowlarr',
  endpoint: 'http://nas.local:9696',
  builtIn: false,
  healthStatus: 'offline',
  priority: 2,
  mediaKinds: ['video'],
}

function activity(): IndexerActivity[] {
  const now = Date.now()
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
  return [
    {
      indexerId: BUILTIN_KNABEN_INDEXER_ID,
      checks: [
        { checkedAt: at(70), ok: true, latencyMs: 300, message: null },
        { checkedAt: at(10), ok: true, latencyMs: 340, message: null },
      ],
      averageLatencyMs: 320,
      failingSince: null,
      requestsFoundThisWeek: 26,
      averageResults: 4.2,
    },
    {
      indexerId: 'prowlarr-1',
      checks: [
        { checkedAt: at(100), ok: true, latencyMs: 200, message: null },
        { checkedAt: at(40), ok: false, latencyMs: 10, message: 'connect ECONNREFUSED 192.168.1.20:9696' },
        { checkedAt: at(10), ok: false, latencyMs: 10, message: 'connect ECONNREFUSED 192.168.1.20:9696' },
      ],
      averageLatencyMs: 200,
      failingSince: at(40),
      requestsFoundThisWeek: 5,
      averageResults: 11.8,
    },
  ]
}

function release(id: string, title: string, seeders: number, sizeGb: number): IndexerSearchItem {
  return {
    id,
    downloadTarget: null,
    title,
    fileName: null,
    indexer: 'Knaben',
    size: sizeGb * 1024 ** 3,
    seeders,
    leechers: 0,
    files: 1,
    protocol: 'torrent',
    publishDate: null,
    downloadUrl: null,
    magnetUrl: `magnet:?xt=urn:btih:${id.repeat(40).slice(0, 40)}`,
    infoUrl: null,
    infoHash: null,
    categories: [],
    categoryIds: [],
    indexerFlags: [],
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
  }
}

function serveIndexing(options: { neverGet?: NeverGetEntry[] } = {}) {
  let rules: FulfilmentRules = structuredClone(DEFAULT_FULFILMENT_RULES)
  const saved: FulfilmentRules[] = []
  const neverGet = [...(options.neverGet ?? [])]
  server.use(
    http.get('/api/indexers', () => HttpResponse.json({ items: [builtinKnaben, prowlarr] })),
    http.get('/api/indexer-activity', () => HttpResponse.json({ items: activity() })),
    http.get('/api/fulfilment-rules', () => HttpResponse.json(rules)),
    http.put('/api/fulfilment-rules', async ({ request }) => {
      rules = (await request.json()) as FulfilmentRules
      saved.push(rules)
      return HttpResponse.json(rules)
    }),
    http.get('/api/fulfilment-rules/preview', ({ request }) => {
      if (new URL(request.url).searchParams.get('kind') !== 'video') {
        return HttpResponse.json({ sample: null, target: null, releases: [] })
      }
      return HttpResponse.json({
        sample: { mediaKey: 'tmdb:movie:467244', title: 'The Zone of Interest', year: '2023', imageUrl: null },
        target: { kind: 'movie' },
        releases: [
          release('a', 'The.Zone.of.Interest.2023.2160p.WEB-DL.DDP5.1.DV.HDR.H.265-FLUX', 486, 14.8),
          release('b', 'The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264', 1204, 3.2),
          release('c', 'The.Zone.of.Interest.2023.1080p.BluRay.x265', 903, 9.4),
        ],
      })
    }),
    http.get('/api/never-get', () => HttpResponse.json({ items: neverGet })),
    http.delete('/api/never-get/:key', ({ params }) => {
      const index = neverGet.findIndex((entry) => entry.mediaKey === decodeURIComponent(String(params.key)))
      if (index >= 0) neverGet.splice(index, 1)
      return new HttpResponse(null, { status: 204 })
    }),
    http.put('/api/never-get/:key', async ({ params, request }) => {
      const body = (await request.json()) as { title: string; note: string | null }
      const entry = {
        mediaKey: decodeURIComponent(String(params.key)),
        title: body.title,
        note: body.note,
        createdAt: '2026-12-02T00:00:00.000Z',
      }
      neverGet.unshift(entry)
      return HttpResponse.json(entry)
    }),
    http.get('/api/catalog/items', () =>
      HttpResponse.json({
        items: [
          {
            id: 1003596,
            kind: 'movie',
            title: 'Avengers: Doomsday',
            originalTitle: 'Avengers: Doomsday',
            overview: '',
            posterUrl: null,
            backdropUrl: null,
            releaseYear: '2026',
            rating: null,
            genres: [],
          },
        ],
      }),
    ),
  )
  return { saved }
}

describe('Indexing', () => {
  it('shows each indexer with its health history, priority, use and weekly stats [spec: indexing/indexer-health]', async () => {
    serveIndexing()
    renderApp('/admin/indexers')

    const knaben = await screen.findByRole('region', { name: 'Knaben' })
    expect(within(knaben).getByText('Built-in')).toBeInTheDocument()
    expect(await within(knaben).findByText('Healthy · 320 ms average')).toBeInTheDocument()
    expect(within(knaben).getByRole('img', { name: 'Last 24 hours: 2 healthy, 0 failed' })).toBeInTheDocument()
    expect(within(knaben).getByText('26')).toBeInTheDocument()
    expect(within(knaben).getByText('4.2')).toBeInTheDocument()
    expect(within(knaben).getByText('Priority 1')).toBeInTheDocument()
    expect(within(knaben).getByText('Searched first')).toBeInTheDocument()
    expect(within(knaben).getByText('Films & Series · Music · Books')).toBeInTheDocument()

    const failing = screen.getByRole('region', { name: 'Prowlarr' })
    expect(within(failing).getByText(/^Failing · since/)).toBeInTheDocument()
    expect(within(failing).getByText('Last: connect ECONNREFUSED 192.168.1.20:9696')).toBeInTheDocument()
    expect(within(failing).getByRole('img', { name: 'Last 24 hours: 1 healthy, 2 failed' })).toBeInTheDocument()
    expect(within(failing).getByText('Priority 2')).toBeInTheDocument()
    expect(within(failing).getByText('Films & Series')).toBeInTheDocument()
  })

  it('toggles an indexer off from its row', async () => {
    serveIndexing()
    let patchedEnabled: boolean | undefined
    server.use(
      http.patch(`/api/indexers/${BUILTIN_KNABEN_INDEXER_ID}`, async ({ request }) => {
        const body = (await request.json()) as { enabled?: boolean }
        patchedEnabled = body.enabled
        return HttpResponse.json({ ...builtinKnaben, enabled: Boolean(body.enabled) })
      }),
    )
    renderApp('/admin/indexers')
    const knaben = await screen.findByRole('region', { name: 'Knaben' })
    fireEvent.click(within(knaben).getByRole('switch'))
    await waitFor(() => expect(patchedEnabled).toBe(false))
  })

  it('opens the create flow from the header primary action [spec: navigation/admin-actions]', async () => {
    serveIndexing()
    renderApp('/admin/indexers')

    const header = (await screen.findByRole('heading', { level: 1, name: 'Indexing' })).closest('header')
    if (!header) throw new Error('Expected the indexing page header.')
    fireEvent.click(within(header).getByRole('button', { name: 'Add Prowlarr / Jackett / Torznab' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Add indexer' })).toBeInTheDocument()
    expect(within(dialog).getByText('Priority')).toBeInTheDocument()
    expect(within(dialog).getByText('Used for')).toBeInTheDocument()
  })

  it('shows only one add button in the top bar and no duplicate Indexers heading below it [spec: indexing/single-header-action]', async () => {
    serveIndexing()
    renderApp('/admin/indexers')

    await screen.findByRole('region', { name: 'Knaben' })
    const header = screen.getByRole('heading', { level: 1, name: 'Indexing' }).closest('header')
    if (!header) throw new Error('Expected the indexing page header.')

    const addButtons = screen.getAllByRole('button', { name: 'Add Prowlarr / Jackett / Torznab' })
    expect(addButtons).toHaveLength(1)
    expect(header).toContainElement(addButtons[0])
    expect(screen.queryByRole('heading', { level: 3, name: /Indexers/ })).toBeNull()
  })

  it('previews the release the edited rules would choose, on every change [spec: indexing/rules-preview]', async () => {
    const { saved } = serveIndexing()
    renderApp('/admin/indexers?tab=rules')

    const preview = await screen.findByRole('region', { name: 'Preview' })
    // 4K HDR is first, but 14.8 GB is over the default 8 GB an episode, so 1080p wins;
    // within 1080p the release a browser plays (H.264, AAC) comes first.
    expect(preview).toHaveTextContent('With these rules, The Zone of Interest would get')
    expect(preview).toHaveTextContent('The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264')

    // Raising the size limit lets the 4K HDR release through, at once.
    fireEvent.change(screen.getByRole('combobox', { name: 'Largest episode' }), { target: { value: '15' } })
    await waitFor(() =>
      expect(preview).toHaveTextContent('The.Zone.of.Interest.2023.2160p.WEB-DL.DDP5.1.DV.HDR.H.265-FLUX'),
    )
    expect(preview).toHaveTextContent('4K HDR · WEB-DL')

    // Not preferring what a browser plays lets seeders decide within 1080p.
    fireEvent.change(screen.getByRole('combobox', { name: 'First choice' }), { target: { value: '1080p' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Within a tier' }), { target: { value: 'no' } })
    await waitFor(() => expect(preview).toHaveTextContent('The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264'))

    // Each change is saved.
    await waitFor(() => expect(saved.at(-1)?.video).toMatchObject({ maxSizeGb: 15, preferBrowserPlayable: false }))
    expect(saved.at(-1)?.video.tiers[0]).toBe('1080p')
  })

  it('adds a title to Never get and removes another [spec: indexing/never-get-list]', async () => {
    serveIndexing({
      neverGet: [
        {
          mediaKey: 'tmdb:movie:1',
          title: 'The Hunger Games',
          note: 'own the Blu-ray',
          createdAt: '2026-11-01T00:00:00Z',
        },
      ],
    })
    renderApp('/admin/indexers?tab=rules')

    expect(await screen.findByText('The Hunger Games · own the Blu-ray')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Remove The Hunger Games from the list' }))
    await waitFor(() => expect(screen.queryByText('The Hunger Games · own the Blu-ray')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add to Never get' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Search titles' }), { target: { value: 'avengers' } })
    fireEvent.click(await within(dialog).findByRole('button', { name: /Avengers: Doomsday/ }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add to Never get' })).toBeNull())
    expect(await screen.findByText('Avengers: Doomsday')).toBeInTheDocument()
  })
})
