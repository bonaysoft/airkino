import type {
  AppRuntimeConfig,
  DownloaderSummary,
  DownloadSummary,
  IndexerSummary,
  LibraryTitle,
  RequestSummary,
  StorageScanFile,
  StorageSummary,
  StorageUsageReport,
} from '@shared/types'
import { screen, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { describe, expect, it } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'
import { setupSteps } from './admin-overview'

const GB = 1000 ** 3
const now = Date.now()

const storage: StorageSummary = {
  id: 'storage-od',
  name: 'OneDrive',
  kind: 'onedrive',
  endpoint: 'https://graph.microsoft.com',
  bucket: 'me/drive',
  region: 'auto',
  prefix: 'Movies',
  forcePathStyle: true,
  isDefault: true,
  isEnabled: true,
  credentialsConfigured: true,
  healthStatus: 'online',
  healthMessage: null,
  healthCheckedAt: now,
  createdAt: now,
  updatedAt: now,
}

const node: DownloaderSummary = {
  id: 'node-1',
  description: 'NAS',
  kind: 'airkino_agent',
  supportedSourceTypes: ['magnet'],
  endpoint: '',
  enabled: true,
  healthStatus: 'online',
  healthMessage: null,
  healthCheckedAt: null,
  node: {
    keyThumbprint: 'k',
    nodeName: 'Home NAS',
    joinedAt: '2026-11-01T00:00:00.000Z',
    agentVersion: '0.9.2',
    platform: 'linux/amd64',
    lastSeenAt: null,
  },
  usesLegacyToken: false,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
}

const indexer = { id: 'ix', enabled: true } as IndexerSummary

const runtime = (configured: boolean): AppRuntimeConfig => ({
  tmdb: { mode: 'managed', managedAvailable: true, configured, language: 'en-US' },
  musicbrainz: { mode: 'managed', managedAvailable: true, configured },
  openlibrary: { mode: 'custom', managedAvailable: false, configured: true },
})

function request(overrides: Partial<RequestSummary>): RequestSummary {
  return {
    id: 'request-x',
    mediaKey: 'tmdb:movie:1',
    kind: 'movie',
    seasonNumber: null,
    bookFormat: null,
    followScope: null,
    title: 'A film',
    year: '2026',
    imageUrl: null,
    status: 'pending',
    stage: 'pending',
    rejectionReason: null,
    requester: { id: 'user-1', name: 'Lin' },
    download: null,
    follow: false,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    nextSearchAt: null,
    nextAirDate: null,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString(),
    ...overrides,
  }
}

const running = {
  id: 'dl-1',
  downloaderId: 'node-1',
  name: 'Oppenheimer 1080p WEB-DL',
  status: 'running',
  downloadedBytes: 6.2 * GB,
  totalBytes: 10 * GB,
  downloadBps: 12_100_000,
  pollingRequired: false,
} as DownloadSummary

const officeNode: DownloaderSummary = {
  ...node,
  id: 'node-2',
  healthStatus: 'offline',
  usesLegacyToken: true,
  node: {
    keyThumbprint: 'k2',
    nodeName: 'Office PC',
    joinedAt: '2026-11-01T00:00:00.000Z',
    agentVersion: '0.8.7',
    platform: 'linux/arm64',
    lastSeenAt: new Date(now - 3 * 86_400_000).toISOString(),
  },
}

const libraryTitle = (id: number, title: string): LibraryTitle => ({
  mediaKey: `tmdb:movie:${id}`,
  kind: 'movie',
  id,
  addedAt: new Date(now).toISOString(),
  anime: false,
  media: {
    id,
    kind: 'movie',
    title,
    originalTitle: title,
    overview: '',
    posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`,
    backdropUrl: null,
    releaseYear: '2023',
    rating: null,
    genres: [],
  },
})

function serveOverview(input: {
  storages?: StorageSummary[]
  downloaders?: DownloaderSummary[]
  indexers?: IndexerSummary[]
  configured?: boolean
  pending?: RequestSummary[]
  attention?: RequestSummary[]
  files?: StorageScanFile[]
  usage?: StorageUsageReport
  downloads?: DownloadSummary[]
  active?: RequestSummary[]
  titles?: LibraryTitle[]
}) {
  const page = (items: unknown[]) =>
    HttpResponse.json({ items, pagination: { page: 1, pageSize: 30, totalItems: items.length, totalPages: 1 } })
  server.use(
    http.get('/api/storages', () => page(input.storages ?? [])),
    http.get('/api/downloaders', () => HttpResponse.json({ items: input.downloaders ?? [] })),
    http.get('/api/indexers', () => HttpResponse.json({ items: input.indexers ?? [] })),
    http.get('/api/config', () => HttpResponse.json(runtime(input.configured ?? false))),
    http.get('/api/requests', ({ request: req }) => {
      const params = new URL(req.url).searchParams
      if (params.get('group') === 'attention') return page(input.attention ?? [])
      if (params.get('status') === 'pending') return page(input.pending ?? [])
      if (params.get('group') === 'active') return page(input.active ?? [])
      return page([])
    }),
    http.get('/api/storage-scan-files', () => HttpResponse.json({ items: input.files ?? [] })),
    http.get('/api/storage-usage', () =>
      HttpResponse.json(input.usage ?? { storages: [], library: { movies: 0, series: 0, episodes: 0 } }),
    ),
    http.get('/api/downloads', () => page(input.downloads ?? [])),
    http.get('/api/library/recent-titles', () =>
      HttpResponse.json({ items: (input.titles ?? []).map((title) => ({ ...title, newEpisodes: null })) }),
    ),
  )
}

describe('AdminOverviewPage', () => {
  it('lists what needs the administrator with a way in, then the library, downloads and recent titles [spec: admin/overview-attention]', async () => {
    serveOverview({
      storages: [storage],
      downloaders: [node, officeNode],
      indexers: [indexer],
      configured: true,
      pending: [
        request({ id: 'p1', imageUrl: 'https://image.tmdb.org/t/p/w92/a.jpg' }),
        request({ id: 'p2', requester: { id: 'u2', name: 'Mum' } }),
        request({ id: 'p3' }),
      ],
      attention: [
        request({
          id: 'att-1',
          title: 'The Zone of Interest',
          status: 'approved',
          stage: 'failed',
          fulfilmentMessage: 'no-release',
          fulfilmentDetail: { found: 5, rejections: ['too-few-seeders', 'tier-not-wanted', 'too-large'] },
        }),
      ],
      files: [
        {
          id: 'f1',
          scanId: 's1',
          storageId: storage.id,
          path: 'Movies/a.mkv',
          name: 'a.mkv',
          sizeBytes: GB,
          collectionType: 'movies',
          status: 'unidentified',
          reason: 'no_match',
          error: null,
          guess: { title: 'a', year: null, seasonNumber: null, episodeNumber: null },
          guessed: true,
          media: null,
          match: null,
          scannedAt: new Date(now - 86_400_000).toISOString(),
        },
      ],
      usage: {
        storages: [
          {
            storageId: storage.id,
            totalBytes: 1000 * GB,
            usedBytes: 920 * GB,
            byKind: { movie: 610 * GB, series: 250 * GB, unidentified: 20 * GB },
          },
        ],
        library: { movies: 1248, series: 86, episodes: 3412 },
      },
      downloads: [running],
      active: [
        request({
          id: 'r-dl',
          status: 'approved',
          stage: 'downloading',
          imageUrl: 'https://image.tmdb.org/t/p/w92/oppenheimer.jpg',
          download: { id: 'dl-1', status: 'running', downloadedBytes: 0, totalBytes: null },
        }),
      ],
      titles: [libraryTitle(792307, 'Poor Things'), libraryTitle(915935, 'Anatomy of a Fall')],
    })

    renderApp('/admin')

    // The page title sits in the top bar; the sections follow with no headline or description.
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument()
    const needs = (await screen.findByRole('heading', { level: 2, name: 'Needs you' })).closest('section')
    if (!needs) throw new Error('Expected the Needs you section.')
    const approvals = await within(needs).findByRole('link', { name: /3 requests wait for approval/ })
    expect(approvals).toHaveAttribute('href', '/admin/requests')
    expect(approvals).toHaveTextContent('Lin 2, Mum 1')
    const failed = within(needs).getByRole('link', { name: /Could not fetch The Zone of Interest automatically/ })
    expect(failed).toHaveAttribute('href', '/admin/requests?tab=attention&pick=att-1')
    expect(failed).toHaveTextContent(
      'Found 5 releases, but none pass the rules (too few seeders or a quality you did not choose)',
    )
    const files = await within(needs).findByRole('link', { name: /1 imported file was not identified/ })
    expect(files).toHaveAttribute('href', `/admin/storages?match=1&storage=${storage.id}`)
    expect(files).toHaveTextContent('From the scan of OneDrive yesterday; we have a guess for 1')

    // A complete setup shows no checklist.
    expect(screen.queryByRole('heading', { name: 'Get set up' })).not.toBeInTheDocument()

    const library = screen.getByRole('heading', { name: 'Library' }).closest('section') as HTMLElement
    expect(await within(library).findByText('1,248')).toBeInTheDocument()
    expect(within(library).getByText('series · 3,412 episodes')).toBeInTheDocument()
    // Sizes are decimal, as drives state their quota.
    expect(within(library).getByText('0.92 / 1 TB · Nearly full')).toBeInTheDocument()
    expect(within(library).getByText('920 GB · on 1 storage')).toBeInTheDocument()

    const downloading = screen.getByRole('heading', { name: 'Downloading' }).closest('section') as HTMLElement
    expect(await within(downloading).findByText('Oppenheimer 1080p WEB-DL')).toBeInTheDocument()
    expect(within(downloading).getByText('Home NAS')).toBeInTheDocument()
    expect(within(downloading).getByText('Linux · amd64 · v0.9.2')).toBeInTheDocument()
    expect(within(downloading).getByText('1 task · 12.1 MB/s')).toBeInTheDocument()
    const row = within(downloading).getByText('Oppenheimer 1080p WEB-DL').closest('li') as HTMLElement
    expect(await within(row).findByText(/about 6 min/)).toBeInTheDocument()
    expect(row.querySelector('img')).toHaveAttribute('src', 'https://image.tmdb.org/t/p/w92/oppenheimer.jpg')
    expect(within(downloading).getByText('Offline since 3 days ago')).toBeInTheDocument()
    expect(within(downloading).getByText(/It runs an old version/)).toBeInTheDocument()

    const recent = (await screen.findByRole('heading', { name: 'Recently added' })).closest('section') as HTMLElement
    expect(within(recent).getByRole('link', { name: 'Poor Things' })).toHaveAttribute('href', '/movies/792307')
  })

  it('shows a new instance the setup steps in order, each linking to its page [spec: admin/overview-setup-checklist]', async () => {
    serveOverview({})

    renderApp('/admin')

    const setup = (await screen.findByRole('heading', { name: 'Get set up' })).closest('section') as HTMLElement
    const steps = within(setup).getAllByRole('listitem')
    expect(steps.map((step) => step.querySelector('b')?.textContent)).toEqual([
      'Connect a storage',
      'Add a download node or hosted download',
      'Add an indexer',
      'Set up metadata sources',
    ])
    expect(steps[0]).toHaveAttribute('aria-current', 'step')
    expect(steps.map((step) => within(step).getByRole('link').getAttribute('href'))).toEqual([
      '/admin/storages',
      '/admin/downloaders',
      '/admin/indexers',
      '/admin/media-sources',
    ])
    // The steps are numbered by their order alone, and empty sections do not pile up below them.
    expect(within(setup).queryByText(/Step \d/)).not.toBeInTheDocument()
    await screen.findByRole('heading', { name: 'Get set up' })
    expect(screen.queryByText('Nothing needs you right now.')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Library' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Downloading' })).not.toBeInTheDocument()
  })

  it('marks finished steps done and keeps the sections that have something in them', async () => {
    serveOverview({ storages: [storage] })

    renderApp('/admin')

    const setup = (await screen.findByRole('heading', { name: 'Get set up' })).closest('section') as HTMLElement
    const [first, second] = within(setup).getAllByRole('listitem')
    expect(first).toHaveTextContent('Done')
    expect(within(first as HTMLElement).queryByRole('link')).not.toBeInTheDocument()
    expect(second).toHaveAttribute('aria-current', 'step')
    expect(await screen.findByRole('heading', { name: 'Library' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Downloading' })).not.toBeInTheDocument()
  })

  it('marks each step done once configured, counting hosted download and only joined nodes', () => {
    const base = { storages: [], downloaders: [], indexerEnabled: false, metadataConfigured: false }
    expect(setupSteps(base).map((step) => step.done)).toEqual([false, false, false, false])
    expect(
      setupSteps({
        storages: [storage],
        downloaders: [{ ...node, node: null }],
        indexerEnabled: true,
        metadataConfigured: true,
      }).map((step) => step.done),
    ).toEqual([true, false, true, true])
    expect(setupSteps({ ...base, downloaders: [{ ...node, node: null, kind: 'airkino_cloud' }] })[1]?.done).toBe(true)
    expect(setupSteps({ ...base, downloaders: [{ ...node, enabled: false }] })[1]?.done).toBe(false)
    expect(setupSteps({ ...base, storages: [{ ...storage, isEnabled: false }] })[0]?.done).toBe(false)
  })
})
