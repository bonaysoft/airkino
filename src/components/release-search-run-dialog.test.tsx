import type { TorrentFull } from '@shared/types/acquisition'
import '@/i18n'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReleaseSearchRunDialog } from '@/components/release-search-run-dialog'
import { type ReleaseSearchProgressHandler, searchMediaReleasesInSteps } from '@/lib/release-search'
import type { ReleaseSearchContext } from '@/lib/release-search-context'

vi.mock('@/lib/release-search', async (original) => ({
  ...(await original<typeof import('@/lib/release-search')>()),
  searchMediaReleasesInSteps: vi.fn(),
  searchResourceReleasesInSteps: vi.fn(),
}))
vi.mock('@/hooks/use-downloader-queries', () => ({
  useDownloaderChoices: () => ({ data: [], error: null, isLoading: false }),
}))
vi.mock('@/hooks/use-storage-queries', () => ({
  useStorageChoices: () => ({ data: [], error: null, isLoading: false }),
}))

afterEach(() => vi.restoreAllMocks())

describe('ReleaseSearchRunDialog', () => {
  it('searches while open, shows the results in the dialog, and aborts when it closes [spec: search/release-search-dialog]', async () => {
    mockDesktop()
    let report: ReleaseSearchProgressHandler = () => undefined
    let finish: (items: TorrentFull[]) => void = () => undefined
    let signal: AbortSignal | undefined
    vi.mocked(searchMediaReleasesInSteps).mockImplementation((_input, onProgress, options) => {
      report = onProgress
      signal = options?.signal
      return new Promise((resolve) => {
        finish = (items) => resolve({ items, stoppedEarly: false })
      })
    })

    const view = render(<ReleaseSearchRunDialog context={context()} onClose={() => undefined} />)

    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(searchMediaReleasesInSteps).toHaveBeenCalledOnce()
    report({ completed: 0, total: 2, active: 2, phase: 'automatic', steps: [] }, [])
    expect((await screen.findAllByText('0 / 2 complete, 2 requests running')).length).toBeGreaterThan(0)

    finish([release('Dune 2021 2160p WEB-DL')])
    expect((await screen.findAllByText('Dune 2021 2160p WEB-DL')).length).toBeGreaterThan(0)
    expect(signal?.aborted).toBe(false)

    view.unmount()
    expect(signal?.aborted).toBe(true)
  })
})

function context(): ReleaseSearchContext {
  return {
    mode: 'media',
    media: { id: 438631, kind: 'movie', title: 'Dune', releaseYear: '2021' } as ReleaseSearchContext['media'],
    displayQuery: 'Dune 2021',
    search: { query: 'Dune 2021', title: 'Dune', aliases: [], kind: 'movie', year: '2021' },
    fingerprint: 'movie:438631',
  }
}

function release(title: string): TorrentFull {
  return {
    ...{
      id: 'release-1',
      downloadTarget: null,
      title: 'Test Movie 2026 1080p WEB-DL',
      fileName: null,
      indexer: 'Test Indexer',
      size: 1_000,
      quality: {
        resolution: '1080p',
        source: 'webdl',
        codec: null,
        hdr: null,
        audio: null,
        tier: 'good',
        warnings: [],
      },
      availability: { tier: 'medium' },
      seeders: 10,
      leechers: 0,
      files: 1,
      publishDate: null,
      links: { self: '/api/torrents/release-1' },
      resourceRef: 'torrent-ref:v1:test',
      resourceRefExpiresAt: '2026-08-08T00:00:00.000Z',
      sourceType: 'torrent_url',
      infoUrl: null,
      categories: [],
      categoryIds: [],
      indexerFlags: [],
      imdbId: null,
      tmdbId: null,
      tvdbId: null,
    },
    title,
  }
}

function mockDesktop() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: true,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}
