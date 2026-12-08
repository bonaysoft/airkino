import { DEFAULT_FULFILMENT_RULES, type FulfilmentTarget } from '@shared/fulfilment-rules'
import type { TorrentFull } from '@shared/types/acquisition'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ReleaseSearchDialog, type ReleaseSearchMedia } from '@/components/release-search-dialog'
import '@/i18n'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'

const RESOURCE_REF = 'torrent-ref:v1:opaque'
const DOWNLOADER_ID = '90000000-0000-4000-8000-000000000001'
const RELEASE_TITLE = 'Roald Dahl Matilda 1988 EPUB'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a release found by a search', () => {
  it('downloads locally as a file or a magnet, or sends it to a download node, from one menu [spec: search/release-download-choices]', async () => {
    serveDownloads({ downloaders: [downloader()] })
    const submitted: unknown[] = []
    let local: { kind: 'file' | 'magnet'; href: string } = { kind: 'file', href: '/api/downloads/local/content' }
    server.use(
      http.post('/api/downloads', async ({ request }) => {
        const input = (await request.json()) as { downloaderId?: string }
        submitted.push(input)
        if (input.downloaderId) return HttpResponse.json({ id: 'remote-task', status: 'submitted' }, { status: 201 })
        return HttpResponse.json(
          {
            id: 'local',
            ...local,
            mediaType: 'application/x-bittorrent',
            filename: 'Matilda.torrent',
            expiresAt: '2099-01-01T00:00:00.000Z',
            links: { self: '/api/downloads/local' },
          },
          { status: 201 },
        )
      }),
    )
    const opened: string[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      opened.push(this.getAttribute('href') ?? '')
    })

    renderDialog()
    expect(await screen.findByText(RELEASE_TITLE)).toBeInTheDocument()

    await chooseFromDownloadMenu('Download locally')
    await waitFor(() => expect(opened).toEqual(['/api/downloads/local/content']))

    local = { kind: 'magnet', href: 'magnet:?xt=urn:btih:local' }
    await chooseFromDownloadMenu('Download locally')
    await waitFor(() => expect(opened.at(-1)).toBe('magnet:?xt=urn:btih:local'))

    await chooseFromDownloadMenu('Airtrove Agent · Home agent')
    await waitFor(() => expect(submitted).toHaveLength(3))
    expect(submitted).toEqual([
      { resourceRef: RESOURCE_REF },
      { resourceRef: RESOURCE_REF },
      { downloaderId: DOWNLOADER_ID, resourceRef: RESOURCE_REF },
    ])
  })
})

async function chooseFromDownloadMenu(choice: string) {
  const trigger = screen.getByRole('button', { name: 'Download' })
  await waitFor(() => expect(trigger).toBeEnabled())
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole('menuitem', { name: choice }))
}

function renderDialog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <ReleaseSearchDialog
        media={media}
        query="Matilda Roald Dahl 1988 ebook"
        items={[release]}
        loading={false}
        error={null}
        onClose={() => {}}
        onSearch={() => {}}
        rules={DEFAULT_FULFILMENT_RULES}
        rulesLoading={false}
        target={bookTarget}
      />
    </QueryClientProvider>,
  )
}

function serveDownloads({ downloaders }: { downloaders: unknown[] }) {
  server.use(
    http.get('/api/downloaders', () => HttpResponse.json({ items: downloaders })),
    http.get('/api/storages', () =>
      HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 } }),
    ),
  )
}

function downloader() {
  return {
    id: DOWNLOADER_ID,
    kind: 'agent',
    description: 'Home agent',
    enabled: true,
    supportedSourceTypes: ['torrent_url', 'magnet', 'http'],
  }
}

const bookTarget: FulfilmentTarget = { kind: 'book', bookFormat: 'ebook' }

const media: ReleaseSearchMedia = {
  id: 45883,
  kind: 'movie',
  title: 'Matilda',
  originalTitle: 'Matilda',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseYear: '1988',
  rating: null,
  genres: [],
}

const release: TorrentFull = {
  id: 'release-1',
  downloadTarget: 'ebook',
  title: RELEASE_TITLE,
  fileName: null,
  indexer: 'Prowlarr',
  size: 700 * 1024 * 1024,
  quality: {
    resolution: 'other',
    source: 'unknown',
    codec: null,
    hdr: null,
    audio: null,
    tier: 'unknown',
    warnings: [],
  },
  availability: { tier: 'high' },
  seeders: 42,
  leechers: 1,
  files: 10,
  publishDate: null,
  links: { self: '/api/torrents/release-1' },
  sourceType: 'torrent_url',
  infoUrl: null,
  categories: ['Books', 'Ebook'],
  categoryIds: [7000, 7020],
  indexerFlags: [],
  imdbId: null,
  tmdbId: null,
  tvdbId: null,
  resourceRef: RESOURCE_REF,
  resourceRefExpiresAt: '2099-01-01T00:00:00.000Z',
}
