import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw'
import { renderApp } from '@/test/render-app'

const BOOK_KEY = 'openlibrary:work:OL45883W'
const RELEASE_PATH = '/books/OL45883W/releases/ebook'
const RELEASE_TITLE = 'Roald Dahl Matilda 1988 EPUB'
const RESOURCE_REF = 'torrent-ref:v1:opaque'
const DOWNLOADER_ID = '90000000-0000-4000-8000-000000000001'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the release search page', () => {
  it('opens the filters in a sheet from Filters on a phone', async () => {
    serveReleaseSearch()
    renderApp(RELEASE_PATH)

    expect(await screen.findByText(RELEASE_TITLE)).toBeInTheDocument()
    expect(screen.getByText('Ebook / 1988 / Search query: Matilda Roald Dahl 1988 ebook')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('heading', { name: 'Filters' })).toBeInTheDocument()
    expect(within(sheet).getByPlaceholderText('Filter titles or indexers')).toBeInTheDocument()
  })

  it('downloads a release locally as a file or a magnet, or sends it to a download node, from one menu [spec: search/release-download-choices]', async () => {
    serveReleaseSearch({ downloaders: [downloader()] })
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
    renderApp(RELEASE_PATH)
    await screen.findByText(RELEASE_TITLE)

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

function downloader() {
  return {
    id: DOWNLOADER_ID,
    kind: 'airkino_agent',
    description: 'Home agent',
    enabled: true,
    supportedSourceTypes: ['torrent_url', 'magnet', 'http'],
  }
}

function serveReleaseSearch({ downloaders = [] as unknown[] } = {}) {
  server.use(
    http.get('/api/downloaders', () => HttpResponse.json({ items: downloaders })),
    http.get('/api/storages', () =>
      HttpResponse.json({ items: [], pagination: { page: 1, pageSize: 50, totalItems: 0, totalPages: 0 } }),
    ),
    http.get(`/api/catalog/books/${encodeURIComponent(BOOK_KEY)}`, () =>
      HttpResponse.json({
        mediaKey: BOOK_KEY,
        title: 'Matilda',
        authors: ['Roald Dahl'],
        languages: ['eng'],
        firstPublishYear: 1988,
        coverUrl: null,
        isbnCandidates: ['9780140328721'],
        editionKeys: ['OL7353617M'],
        aliases: [],
        description: 'A clever child loves books.',
        covers: [],
        workKey: BOOK_KEY,
        editionKey: 'openlibrary:edition:OL7353617M',
        editions: [],
      }),
    ),
    http.get('/api/torrents', () =>
      HttpResponse.json({
        items: [
          {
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
            publishDate: '2026-07-01T00:00:00.000Z',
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
          },
        ],
        pagination: { page: 1, pageSize: 50, totalItems: 1, totalPages: 1 },
      }),
    ),
  )
}
