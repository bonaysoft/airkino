import type { Env } from '@server/env'
import { bookWork } from '@server/test-support/composed-books'
import { DEFAULT_FULFILMENT_RULES, type FulfilmentRules } from '@shared/fulfilment-rules'
import { type IndexerSearchItem, NO_WEEKLY_QUOTAS } from '@shared/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { DownloadStreamError, startStreamingDownload } from './download-streams'
import { listIndexerActivity, probeEnabledIndexers } from './indexers'
import { fulfilAlbumFromSources, fulfilSongRequest } from './music-fulfilment'
import { IndexerNotConfiguredError, type IndexerRecord, type RequestRecord } from './ports'
import {
  fulfilDueRequests,
  fulfilRequest,
  fulfilWithRelease,
  getFulfilmentRules,
  MISSING_FORMAT_SEARCH_MS,
  previewCandidates,
  retryFulfilment,
  saveFulfilmentRules,
  scheduleFulfilment,
  scheduleUpgradeSearch,
  searchRequestReleases,
} from './request-fulfilment'
import { memoryTitleSummaries } from './testing/title-summaries'

/** Pro, as the last license sync left it: these tests exercise what Community limits (ADR 0010). */
const PRO_LICENCE = {
  instanceRegistrationsRepo: { get: async () => ({ license: { status: 'active', entitlements: ['pro'] } }) },
}

import { createRequest } from './requests'

vi.mock('./media-sources', () => ({
  resolveSourceTarget: vi.fn(async () => ({ kind: 'tmdb', language: 'en-US' })),
  resolveMusicTargets: vi.fn(async () => ({})),
}))
vi.mock('./download-streams', async (original) => ({
  ...(await original<typeof import('./download-streams')>()),
  startStreamingDownload: vi.fn(),
}))

vi.mock('./music-fulfilment', () => ({
  fillingSongBySong: vi.fn(async () => false),
  fulfilAlbumFromSources: vi.fn(async () => ({ kind: 'waiting', message: 'no-release' })),
  fulfilSongRequest: vi.fn(async () => ({ kind: 'started', downloadIds: ['song-download'] })),
}))

const env = {} as Env
const DAY = 24 * 3_600_000
const NOW = Date.parse('2026-12-02T08:00:00.000Z')
const GB = 1024 ** 3

function release(title: string, overrides: Partial<IndexerSearchItem> = {}): IndexerSearchItem {
  return {
    id: title,
    downloadTarget: null,
    title,
    fileName: null,
    indexer: 'Knaben',
    size: 4 * GB,
    seeders: 100,
    leechers: 0,
    files: 1,
    protocol: 'torrent',
    publishDate: null,
    downloadUrl: null,
    magnetUrl: null,
    infoUrl: null,
    infoHash: [...title]
      .reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 1e9, 7)
      .toString(16)
      .padStart(40, '0'),
    categories: [],
    categoryIds: [],
    indexerFlags: [],
    imdbId: null,
    tmdbId: null,
    tvdbId: null,
    ...overrides,
  }
}

function indexer(id: string, overrides: Partial<IndexerRecord> = {}): IndexerRecord {
  return {
    id,
    description: null,
    kind: 'knaben',
    config: { endpoint: `https://${id}.test`, credentials: {}, options: {} },
    enabled: true,
    healthStatus: 'online',
    healthMessage: null,
    healthCheckedAt: null,
    priority: 1,
    mediaKinds: ['video', 'music', 'book'],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function requestRecord(overrides: Partial<RequestRecord> = {}): RequestRecord {
  return {
    id: 'request-1',
    requestedByUserId: 'member',
    requesterName: 'Member',
    mediaKey: 'tmdb:movie:467244',
    seasonNumber: null,
    bookFormat: null,
    status: 'approved',
    rejectionReason: null,
    downloadId: null,
    download: null,
    downloadOwnerId: null,
    display: { title: 'The Zone of Interest', year: '2023', imageUrl: null },
    subscriptionId: null,
    fulfilment: null,
    fulfilmentMessage: null,
    fulfilmentDetail: null,
    lastSearchedAt: null,
    nextSearchAt: null,
    nextAirDate: null,
    release: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

function createDeps(
  options: {
    releases?: Record<string, IndexerSearchItem[]>
    indexers?: IndexerRecord[]
    heldBookFormats?: string[]
    downloadCompletedAt?: string | null
  } = {},
) {
  const rows = new Map<string, RequestRecord>()
  let savedRules: FulfilmentRules | null = null
  const checks: Array<Parameters<NonNullable<Deps['indexerChecksRepo']>['add']>[0]> = []
  const searches: Array<{ indexer: string; query: string }> = []
  const indexers = options.indexers ?? [indexer('knaben')]
  const releases = options.releases ?? {}
  const search = vi.fn(async (config: { endpoint: string }, input: { query: string }) => {
    const id = new URL(config.endpoint).hostname.split('.')[0] ?? ''
    searches.push({ indexer: id, query: input.query })
    if (id === 'broken') throw new Error('connect ECONNREFUSED')
    return releases[`${id}:${input.query}`] ?? releases[input.query] ?? []
  })
  const requestsRepo = {
    rows,
    create: vi.fn(async (input) => {
      const record = requestRecord({
        id: input.id,
        requestedByUserId: input.requestedByUserId,
        mediaKey: input.mediaKey,
        seasonNumber: input.seasonNumber,
        status: input.status ?? 'pending',
        display: input.display,
      })
      rows.set(record.id, record)
      return record
    }),
    get: vi.fn(async (id: string) => rows.get(id) ?? null),
    transition: vi.fn(async (id: string, from: string, patch: Partial<RequestRecord>, now: number) => {
      const row = rows.get(id)
      if (row?.status !== from) return null
      Object.assign(row, patch, { updatedAt: now })
      return row
    }),
    list: vi.fn(async () => ({ items: [...rows.values()], total: rows.size })),
    attachDownload: vi.fn(async (id: string, downloadId: string, now: number, release) => {
      const row = rows.get(id)
      if (!row) return false
      Object.assign(row, {
        status: 'approved',
        downloadId,
        download: { id: downloadId, status: 'submitted', downloadedBytes: 0, totalBytes: null },
        downloadOwnerId: row.requestedByUserId,
        fulfilment: null,
        fulfilmentMessage: null,
        updatedAt: now,
        ...(release
          ? {
              release: { title: release.title, indexerId: release.indexerId, grade: release.grade },
              nextSearchAt: release.nextSearchAt,
              lastSearchedAt: now,
            }
          : { nextSearchAt: null }),
      })
      return true
    }),
    setFulfilment: vi.fn(async (id: string, patch: Partial<RequestRecord>, now: number) => {
      const row = rows.get(id)
      if (row) Object.assign(row, patch, { updatedAt: now })
    }),
    listDue: vi.fn(async (now: number) =>
      [...rows.values()].filter((row) => row.nextSearchAt !== null && row.nextSearchAt <= now),
    ),
    listByDownloads: vi.fn(async (ids: readonly string[]) =>
      [...rows.values()].filter((row) => row.downloadId && ids.includes(row.downloadId)),
    ),
    countFulfilledByIndexerSince: vi.fn(async () => ({ knaben: 3 })),
  }
  const downloads: Array<{ status: string; spec: { title?: string } }> = []
  vi.mocked(startStreamingDownload).mockImplementation(async (_deps, _env, actor, key, input) => {
    downloads.push({ status: 'submitted', spec: { title: input.title } })
    return { id: `download-${downloads.length}`, userId: actor.userId, idempotencyKey: key } as never
  })
  const deps = {
    requestsRepo,
    indexersRepo: {
      listEnabled: vi.fn(async () => indexers.filter((row) => row.enabled)),
      list: vi.fn(async () => indexers),
      setHealth: vi.fn(async () => null),
    },
    indexerGateways: {
      knaben: {
        search,
        probe: vi.fn(async (config: { endpoint: string }) => {
          if (config.endpoint.includes('broken')) throw new Error('connect ECONNREFUSED')
        }),
      },
    },
    indexerChecksRepo: {
      add: vi.fn(async (check) => {
        checks.push(check)
      }),
      listSince: vi.fn(async () => checks.map((check) => ({ resultCount: null, message: null, ...check }))),
      deleteBefore: vi.fn(),
    },
    fulfilmentRulesRepo: {
      get: vi.fn(async () => savedRules),
      put: vi.fn(async (rules: FulfilmentRules) => {
        savedRules = rules
      }),
    },
    requestPoliciesRepo: {
      get: vi.fn(async (userId: string) => ({ autoApprove: userId === 'trusted', weeklyQuotas: NO_WEEKLY_QUOTAS })),
    },
    titleSummariesRepo: memoryTitleSummaries(),
    mediaProvider: {
      summary: vi.fn(async (_source: unknown, kind: 'movie' | 'tv', id: number) => ({
        id,
        kind,
        title: kind === 'movie' ? 'The Zone of Interest' : 'Severance',
        releaseYear: kind === 'movie' ? '2023' : '2022',
        posterUrl: null,
      })),
      imdbId: vi.fn(async () => null),
      season: vi.fn(async (_source: unknown, _id: number, seasonNumber: number) => ({
        seasonNumber,
        episodeCount: 3,
        episodes: [
          { episodeNumber: 1, airDate: '2026-11-20' },
          { episodeNumber: 2, airDate: '2026-11-27' },
          { episodeNumber: 3, airDate: '2026-12-11' },
        ],
      })),
    },
    musicProvider: {
      details: vi.fn(async () => ({ title: 'Blue', artist: 'Joni Mitchell', releaseYear: '1971', coverArt: {} })),
    },
    composedBooks: { read: async () => bookWork() },
    mediaFilesRepo: { listByTitles: vi.fn(async () => [] as Array<{ episodeNumber: number | null }>) },
    downloadsRepo: {
      listByIdempotencyPrefix: vi.fn(async () => downloads),
      get: vi.fn(async () => ({ completedAt: options.downloadCompletedAt ?? null })),
    },
    bookLibraryRepo: {
      listFiles: vi.fn(async () => (options.heldBookFormats ?? []).map((format) => ({ format }))),
    },
    ...PRO_LICENCE,
  } as unknown as Deps
  return { deps, rows, checks, searches, downloads, requestsRepo }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.mocked(startStreamingDownload).mockReset()
})

describe('automatic fulfilment', () => {
  it('starts the download the rules choose for an auto-approved request, with nobody stepping in [spec: requests/auto-fulfil]', async () => {
    const { deps, rows, searches } = createDeps({
      releases: {
        'The Zone of Interest 2023': [
          release('The.Zone.of.Interest.2023.720p.HDTV', { seeders: 900 }),
          release('The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264', { seeders: 1204 }),
          release('The.Zone.of.Interest.2023.CAM.1080p', { seeders: 3000 }),
        ],
      },
    })
    const created = await createRequest(deps, { userId: 'trusted', isAdmin: false }, { mediaKey: 'tmdb:movie:467244' })
    expect(created.status).toBe('approved')
    // Without a queue, scheduling fulfils at once.
    await scheduleFulfilment(deps, env, created.id)

    expect(searches).toEqual([{ indexer: 'knaben', query: 'The Zone of Interest 2023' }])
    expect(startStreamingDownload).toHaveBeenCalledWith(
      deps,
      env,
      { userId: 'trusted', isAdmin: false },
      expect.stringMatching(new RegExp(`^request:${created.id}:`)),
      expect.objectContaining({
        title: 'The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264',
        mediaKey: 'tmdb:movie:467244',
      }),
    )
    expect(rows.get(created.id)).toMatchObject({
      downloadId: 'download-1',
      release: { title: 'The.Zone.of.Interest.2023.1080p.WEB-DL.AAC.H.264', indexerId: 'knaben', grade: '1080p' },
    })
    // A member without the policy waits for approval.
    const pending = await createRequest(deps, { userId: 'member', isAdmin: false }, { mediaKey: 'tmdb:movie:1' })
    expect(pending.status).toBe('pending')
    expect(await fulfilRequest(deps, env, pending.id)).toEqual({ kind: 'skipped' })
  })

  it('tells the administrators once that a request needs a release picked by hand', async () => {
    const notifications = await import('./notifications')
    const told = vi.spyOn(notifications, 'notifyRequest').mockResolvedValue()
    const { deps, rows } = createDeps({ releases: {} })
    rows.set('request-1', requestRecord())

    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'waiting', message: 'no-release' })
    expect(await fulfilRequest(deps, env, 'request-1', NOW + 2 * DAY)).toEqual({
      kind: 'waiting',
      message: 'no-release',
    })
    expect(told).toHaveBeenCalledTimes(1)
    expect(told).toHaveBeenCalledWith(deps, 'fulfilment-failed', expect.objectContaining({ id: 'request-1' }))
    told.mockRestore()
  })

  it('a search whose releases all fail the rules records how many it found and why', async () => {
    const { deps, rows } = createDeps({
      releases: {
        'The Zone of Interest 2023': [
          release('The.Zone.of.Interest.2023.1080p.WEB-DL', { seeders: 0 }),
          release('The.Zone.of.Interest.2023.2160p.WEB-DL', { seeders: 1 }),
          release('The.Zone.of.Interest.2023.CAM', { seeders: 300 }),
        ],
      },
    })
    rows.set('request-1', requestRecord())

    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'waiting', message: 'no-release' })
    expect(rows.get('request-1')?.fulfilmentDetail).toEqual({
      found: 3,
      rejections: ['too-few-seeders', 'excluded-word'],
    })
  })

  it('a request with no acceptable release waits and is searched again after the interval [spec: requests/wait-and-retry]', async () => {
    const found: Record<string, IndexerSearchItem[]> = {}
    const { deps, rows, searches } = createDeps({ releases: found })
    rows.set('request-1', requestRecord())

    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'waiting', message: 'no-release' })
    expect(rows.get('request-1')).toMatchObject({
      fulfilment: 'waiting',
      fulfilmentMessage: 'no-release',
      fulfilmentDetail: null,
      lastSearchedAt: NOW,
      nextSearchAt: NOW + DAY,
    })

    // Not due yet: the scheduled run leaves it alone.
    await fulfilDueRequests(deps, env, NOW + DAY - 1)
    expect(searches).toHaveLength(1)

    // A day later a release passes the rules, and its download starts.
    found['The Zone of Interest 2023'] = [release('The.Zone.of.Interest.2023.1080p.WEB-DL.H.264')]
    await fulfilDueRequests(deps, env, NOW + DAY)
    expect(searches).toHaveLength(2)
    expect(rows.get('request-1')).toMatchObject({ downloadId: 'download-1', fulfilment: null, nextSearchAt: null })
    // A running download is left alone.
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'skipped' })
  })

  it('records why nothing started: unreleased, unreachable indexers, no indexer, no download node', async () => {
    const { deps, rows } = createDeps({ indexers: [indexer('broken')] })
    rows.set('request-1', requestRecord())
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'failed', message: 'indexers-unreachable' })
    expect(rows.get('request-1')?.nextSearchAt).toBe(NOW + 3_600_000)

    const none = createDeps({ indexers: [] })
    none.rows.set('request-1', requestRecord())
    expect(await fulfilRequest(none.deps, env, 'request-1')).toEqual({ kind: 'failed', message: 'no-indexer' })

    const future = createDeps()
    future.rows.set('request-1', requestRecord())
    vi.mocked(future.deps.mediaProvider.summary).mockResolvedValueOnce({
      id: 1,
      kind: 'movie',
      title: 'Avengers: Doomsday',
      releaseYear: '2027',
    } as never)
    expect(await fulfilRequest(future.deps, env, 'request-1')).toEqual({ kind: 'waiting', message: 'not-released' })

    const offline = createDeps({
      releases: { 'The Zone of Interest 2023': [release('The.Zone.of.Interest.2023.1080p.WEB-DL.H.264')] },
    })
    offline.rows.set('request-1', requestRecord())
    vi.mocked(startStreamingDownload).mockRejectedValueOnce(
      new DownloadStreamError('agent-offline', 'No Airkino downloader is online.'),
    )
    expect(await fulfilRequest(offline.deps, env, 'request-1')).toEqual({ kind: 'failed', message: 'no-downloader' })
    expect(offline.rows.get('request-1')).toMatchObject({ fulfilment: 'failed', fulfilmentMessage: 'no-downloader' })
  })

  it('searches indexers in priority order and stops at the first with an acceptable release', async () => {
    const { deps, rows, searches, checks } = createDeps({
      indexers: [
        indexer('second', { priority: 2 }),
        indexer('broken', { priority: 1 }),
        indexer('music-only', { priority: 1, mediaKinds: ['music'] }),
        indexer('third', { priority: 3 }),
      ],
      releases: { 'second:The Zone of Interest 2023': [release('The.Zone.of.Interest.2023.1080p.WEB-DL.H.264')] },
    })
    // listEnabled returns them sorted by priority in the real repo.
    vi.mocked(deps.indexersRepo.listEnabled).mockResolvedValue([
      indexer('broken'),
      indexer('music-only', { mediaKinds: ['music'] }),
      indexer('second'),
      indexer('third'),
    ])
    rows.set('request-1', requestRecord())
    await fulfilRequest(deps, env, 'request-1')
    expect(searches.map((search) => search.indexer)).toEqual(['broken', 'second'])
    expect(rows.get('request-1')?.release?.indexerId).toBe('second')
    expect(checks.map((check) => [check.indexerId, check.ok, check.resultCount ?? null])).toEqual([
      ['broken', false, null],
      ['second', true, 1],
    ])
  })

  it('fetches a season episode by episode as they air [spec: requests/season-airs]', async () => {
    const { deps, rows, searches } = createDeps({
      releases: {
        'Severance S03E01': [release('Severance.S03E01.1080p.WEB-DL.H.264')],
        'Severance S03E02': [release('Severance.S03E02.1080p.WEB-DL.H.264')],
      },
    })
    rows.set('request-1', requestRecord({ mediaKey: 'tmdb:tv:95396', seasonNumber: 3 }))
    vi.mocked(deps.mediaFilesRepo.listByTitles).mockResolvedValue([{ episodeNumber: 1 }] as never)

    const outcome = await fulfilRequest(deps, env, 'request-1')
    // Episode 1 is in the library and episode 3 has not aired: only episode 2 starts.
    expect(searches.map((search) => search.query)).toEqual(['Severance S03E02'])
    expect(outcome).toEqual({ kind: 'started', downloadIds: ['download-1'] })
    expect(rows.get('request-1')).toMatchObject({ nextAirDate: '2026-12-11', nextSearchAt: NOW + DAY })

    // Next run: episode 2 is on its way, so nothing new starts.
    expect(await fulfilRequest(deps, env, 'request-1', NOW + DAY)).toEqual({ kind: 'skipped' })
    expect(searches).toHaveLength(1)
  })

  it('a season that has not aired waits, and a finished one is fetched as a pack', async () => {
    const { deps, rows } = createDeps({
      releases: { 'Severance S03': [release('Severance.S03.1080p.WEB-DL.H.264', { size: 12 * GB })] },
    })
    rows.set('request-1', requestRecord({ mediaKey: 'tmdb:tv:95396', seasonNumber: 3 }))
    vi.mocked(deps.mediaProvider.season).mockResolvedValueOnce({
      seasonNumber: 3,
      episodeCount: 2,
      episodes: [
        { episodeNumber: 1, airDate: '2027-01-01' },
        { episodeNumber: 2, airDate: null },
      ],
    } as never)
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'waiting', message: 'not-aired' })
    expect(rows.get('request-1')).toMatchObject({ fulfilmentMessage: 'not-aired', nextAirDate: '2027-01-01' })

    vi.mocked(deps.mediaProvider.season).mockResolvedValueOnce({
      seasonNumber: 3,
      episodeCount: 2,
      episodes: [
        { episodeNumber: 1, airDate: '2026-11-01' },
        { episodeNumber: 2, airDate: '2026-11-08' },
      ],
    } as never)
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'started', downloadIds: ['download-1'] })
    expect(rows.get('request-1')?.release?.title).toBe('Severance.S03.1080p.WEB-DL.H.264')
  })

  it('a season request stays open while the season airs and completes once it has ended and is held [spec: requests/season-airs]', async () => {
    const { deps, rows, searches } = createDeps()
    rows.set('request-1', requestRecord({ mediaKey: 'tmdb:tv:95396', seasonNumber: 3 }))
    vi.mocked(deps.mediaFilesRepo.listByTitles).mockResolvedValue([{ episodeNumber: 1 }, { episodeNumber: 2 }] as never)

    // Every aired episode is held, but episode 3 airs next week: the request stays open.
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'skipped' })
    expect(rows.get('request-1')).toMatchObject({
      status: 'approved',
      nextAirDate: '2026-12-11',
      nextSearchAt: NOW + DAY,
    })

    // The season has ended and the library holds every episode: the request completes.
    vi.mocked(deps.mediaFilesRepo.listByTitles).mockResolvedValue(
      [1, 2, 3].map((episodeNumber) => ({ episodeNumber })) as never,
    )
    const later = Date.parse('2026-12-12T00:00:00Z')
    expect(await fulfilRequest(deps, env, 'request-1', later)).toEqual({ kind: 'skipped' })
    expect(rows.get('request-1')).toMatchObject({ status: 'completed', nextAirDate: null })
    expect(searches).toEqual([])
  })

  it('upgrades a completed title up to the ceiling, and never past it [spec: requests/upgrade]', async () => {
    const { deps, rows, searches } = createDeps({
      releases: {
        'The Zone of Interest 2023': [
          release('The.Zone.of.Interest.2023.2160p.WEB-DL.DV.HDR.H.265', { size: 7 * GB }),
          release('The.Zone.of.Interest.2023.2160p.WEB-DL.H.265', { size: 6 * GB }),
        ],
      },
    })
    await saveFulfilmentRules(deps, {
      ...DEFAULT_FULFILMENT_RULES,
      video: { ...DEFAULT_FULFILMENT_RULES.video, upgrade: true, upgradeCeiling: '2160p' },
    })
    rows.set(
      'request-1',
      requestRecord({
        status: 'completed',
        downloadId: 'download-old',
        download: { id: 'download-old', status: 'completed', downloadedBytes: 1, totalBytes: 1 },
        release: { title: 'The.Zone.of.Interest.2023.1080p', indexerId: 'knaben', grade: '1080p' },
      }),
    )
    // Completion schedules the next upgrade search on the rules' interval.
    await scheduleUpgradeSearch(deps, 'download-old')
    expect(rows.get('request-1')?.nextSearchAt).toBe(NOW + DAY)

    await fulfilDueRequests(deps, env, NOW + DAY)
    expect(rows.get('request-1')).toMatchObject({
      status: 'approved',
      release: { title: 'The.Zone.of.Interest.2023.2160p.WEB-DL.H.265', grade: '2160p' },
      nextSearchAt: null,
    })

    // At the ceiling: never searched again.
    Object.assign(rows.get('request-1') as RequestRecord, { status: 'completed', nextSearchAt: NOW })
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'skipped' })
    expect(searches).toHaveLength(1)
    expect(rows.get('request-1')?.nextSearchAt).toBeNull()
  })

  it('searches albums and books by artist or author', async () => {
    const { deps, rows, searches } = createDeps({
      releases: {
        'Joni Mitchell Blue': [release('Joni Mitchell - Blue (1971) [FLAC]')],
        'Dune Frank Herbert': [release('Frank Herbert - Dune.epub')],
      },
    })
    rows.set(
      'album',
      requestRecord({ id: 'album', mediaKey: 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433' }),
    )
    rows.set('book', requestRecord({ id: 'book', mediaKey: 'openlibrary:work:OL893415W' }))
    expect((await fulfilRequest(deps, env, 'album')).kind).toBe('started')
    expect((await fulfilRequest(deps, env, 'book')).kind).toBe('started')
    expect(searches.map((search) => search.query)).toEqual(['Joni Mitchell Blue', 'Dune Frank Herbert'])
  })
})

describe('books got whole [spec: books/get-whole]', () => {
  const DUNE = 'openlibrary:work:OL893415W'

  it('gets the ebook when one is found, filed as an ebook', async () => {
    const { deps, rows, searches } = createDeps({
      releases: { 'Dune Frank Herbert': [release('Frank Herbert - Dune.epub')] },
    })
    rows.set('book', requestRecord({ id: 'book', mediaKey: DUNE }))
    expect((await fulfilRequest(deps, env, 'book')).kind).toBe('started')
    expect(searches.map((search) => search.query)).toEqual(['Dune Frank Herbert'])
    expect(vi.mocked(startStreamingDownload).mock.calls.at(-1)?.[4]).toMatchObject({ category: 'airkino:ebook' })
  })

  it('gets the audiobook when no ebook is found', async () => {
    const { deps, rows, searches } = createDeps({
      releases: { 'Dune Frank Herbert': [release('Frank Herbert - Dune [M4B]')] },
    })
    rows.set('book', requestRecord({ id: 'book', mediaKey: DUNE }))
    expect((await fulfilRequest(deps, env, 'book')).kind).toBe('started')
    // The ebook searches find no ebook, so the audiobook is searched for.
    expect(searches.map((search) => search.query)).toEqual([
      'Dune Frank Herbert',
      'Dune Frank Herbert',
      'Dune Frank Herbert',
    ])
    expect(vi.mocked(startStreamingDownload).mock.calls.at(-1)?.[4]).toMatchObject({
      title: 'Frank Herbert - Dune [M4B]',
      mediaKey: DUNE,
      category: 'airkino:audiobook',
    })
  })

  it('after the book arrives, looks for the format it lacks and files it as that format', async () => {
    const { deps, rows } = createDeps({
      releases: { 'Dune Frank Herbert audiobook': [release('Frank Herbert - Dune [M4B]')] },
      heldBookFormats: ['ebook'],
      downloadCompletedAt: new Date(NOW - 24 * 60 * 60 * 1000).toISOString(),
    })
    rows.set('book', requestRecord({ id: 'book', mediaKey: DUNE, status: 'completed', downloadId: 'download-0' }))
    await scheduleUpgradeSearch(deps, 'download-0')
    expect(rows.get('book')?.nextSearchAt).toBeGreaterThan(NOW)
    expect((await fulfilRequest(deps, env, 'book')).kind).toBe('started')
    expect(vi.mocked(startStreamingDownload).mock.calls.at(-1)?.[4]).toMatchObject({ category: 'airkino:audiobook' })
  })

  it('stops looking for the missing format a month after the book arrived', async () => {
    const { deps, rows, searches } = createDeps({
      heldBookFormats: ['ebook'],
      downloadCompletedAt: new Date(NOW - MISSING_FORMAT_SEARCH_MS - 1).toISOString(),
    })
    rows.set(
      'book',
      requestRecord({ id: 'book', mediaKey: DUNE, status: 'completed', downloadId: 'download-0', nextSearchAt: NOW }),
    )
    expect(await fulfilRequest(deps, env, 'book')).toEqual({ kind: 'skipped' })
    expect(searches).toEqual([])
    expect(rows.get('book')?.nextSearchAt).toBeNull()
  })

  it('looks for nothing more once the library holds both formats', async () => {
    const { deps, rows } = createDeps({ heldBookFormats: ['ebook', 'audiobook'] })
    rows.set('book', requestRecord({ id: 'book', mediaKey: DUNE, status: 'completed', downloadId: 'download-0' }))
    await scheduleUpgradeSearch(deps, 'download-0')
    expect(rows.get('book')?.nextSearchAt).toBeNull()
  })

  it('an audiobook asked for on its own searches audiobooks by name and is filed as an audiobook', async () => {
    const { deps, rows, searches } = createDeps({
      releases: {
        'Dune Frank Herbert': [release('Frank Herbert - Dune.epub')],
        'Dune Frank Herbert audiobook': [
          release('Frank Herbert - Dune (Audiobook) [MP3]', { seeders: 40 }),
          release('Frank Herbert - Dune [M4B]', { seeders: 3 }),
        ],
      },
    })
    rows.set('audio', requestRecord({ id: 'audio', mediaKey: DUNE, bookFormat: 'audiobook' }))
    expect((await fulfilRequest(deps, env, 'audio')).kind).toBe('started')
    expect(searches.map((search) => search.query)).toEqual(['Dune Frank Herbert', 'Dune Frank Herbert audiobook'])
    expect(vi.mocked(startStreamingDownload).mock.calls.at(-1)?.[4]).toMatchObject({
      title: 'Frank Herbert - Dune [M4B]',
      category: 'airkino:audiobook',
    })
  })
})

describe('manual fulfilment and retries', () => {
  it('lists every release for an administrator and starts the one they pick for the requester', async () => {
    const { deps, rows } = createDeps({
      releases: {
        'The Zone of Interest 2023': [
          release('The.Zone.of.Interest.2023.720p.HDTV'),
          release('The.Zone.of.Interest.2023.1080p.WEB-DL'),
        ],
      },
    })
    rows.set('request-1', requestRecord({ fulfilment: 'waiting', fulfilmentMessage: 'no-release' }))
    const admin = { userId: 'admin', isAdmin: true }
    await expect(searchRequestReleases(deps, { userId: 'member', isAdmin: false }, 'request-1')).rejects.toThrow()
    const found = await searchRequestReleases(deps, admin, 'request-1')
    expect(found.releases.map((item) => item.title)).toEqual([
      'The.Zone.of.Interest.2023.720p.HDTV',
      'The.Zone.of.Interest.2023.1080p.WEB-DL',
    ])

    const fulfilled = await fulfilWithRelease(deps, env, admin, 'request-1', {
      title: 'The.Zone.of.Interest.2023.720p.HDTV',
      infoHash: 'f'.repeat(40),
    })
    expect(startStreamingDownload).toHaveBeenCalledWith(
      deps,
      env,
      { userId: 'member', isAdmin: false },
      expect.stringMatching(/^request:request-1:manual:/),
      expect.objectContaining({ magnet: `magnet:?xt=urn:btih:${'f'.repeat(40)}` }),
    )
    expect(fulfilled).toMatchObject({ downloadId: 'download-1', fulfilment: null })
    await expect(
      fulfilWithRelease(deps, env, admin, 'request-1', { title: 'again', infoHash: 'e'.repeat(40) }),
    ).rejects.toThrow('already downloading')
    await expect(fulfilWithRelease(deps, env, admin, 'missing', { title: 'x' })).rejects.toThrow('not found')
  })

  it('searches again now when the requester retries a waiting request', async () => {
    const { deps, rows, searches } = createDeps()
    rows.set(
      'request-1',
      requestRecord({ fulfilment: 'waiting', fulfilmentMessage: 'no-release', nextSearchAt: NOW + DAY }),
    )
    await retryFulfilment(deps, env, { userId: 'member', isAdmin: false }, 'request-1')
    expect(searches).toHaveLength(1)
    await expect(retryFulfilment(deps, env, { userId: 'stranger', isAdmin: false }, 'request-1')).rejects.toThrow(
      'not found',
    )
  })

  it('reads saved rules over the defaults and previews against the newest film request', async () => {
    const { deps, rows } = createDeps({
      releases: { 'The Zone of Interest 2023': [release('The.Zone.of.Interest.2023.1080p')] },
    })
    expect(await getFulfilmentRules(deps)).toEqual(DEFAULT_FULFILMENT_RULES)
    rows.set('request-1', requestRecord())
    const preview = await previewCandidates(deps, 'video')
    expect(preview.sample).toMatchObject({ mediaKey: 'tmdb:movie:467244', title: 'The Zone of Interest' })
    expect(preview.releases).toHaveLength(1)
    expect(await previewCandidates(deps, 'book')).toEqual({ sample: null, target: null, releases: [] })
  })
})

describe('indexer activity [spec: indexing/indexer-activity]', () => {
  it('keeps each probe and search, and marks a failing indexer since it started failing', async () => {
    const { deps, checks } = createDeps({ indexers: [indexer('knaben'), indexer('broken')] })
    await probeEnabledIndexers(deps, NOW)
    vi.setSystemTime(NOW + 1_800_000)
    await probeEnabledIndexers(deps, NOW + 1_800_000)
    expect(checks.filter((check) => check.kind === 'probe')).toHaveLength(4)
    expect(deps.indexerChecksRepo?.deleteBefore).toHaveBeenCalledWith(NOW + 1_800_000 - 8 * DAY)

    const activity = await listIndexerActivity(deps, NOW + 1_800_000)
    const healthy = activity.find((item) => item.indexerId === 'knaben')
    const failing = activity.find((item) => item.indexerId === 'broken')
    expect(healthy).toMatchObject({ failingSince: null, requestsFoundThisWeek: 3 })
    expect(healthy?.checks).toHaveLength(2)
    expect(failing).toMatchObject({ failingSince: new Date(NOW).toISOString(), averageLatencyMs: null })
    expect(failing?.checks.every((check) => !check.ok)).toBe(true)
  })

  it('reports no indexer for the kind', async () => {
    const { deps, rows } = createDeps({ indexers: [indexer('music-only', { mediaKinds: ['music'] })] })
    rows.set('film', requestRecord({ id: 'film', mediaKey: 'tmdb:movie:603' }))
    expect(await fulfilRequest(deps, env, 'film')).toEqual({ kind: 'failed', message: 'no-indexer' })
    expect(new IndexerNotConfiguredError()).toBeInstanceOf(Error)
  })
})

describe('music requests filled by sources [spec: music/album-from-source]', () => {
  const ALBUM = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'

  it('fetches an album no indexer has from the music connectors, and a song from them alone', async () => {
    vi.mocked(fulfilAlbumFromSources).mockResolvedValueOnce({ kind: 'started', downloadIds: ['song-1'] })
    const { deps, rows, searches } = createDeps({ releases: {} })
    rows.set('request-1', requestRecord({ mediaKey: ALBUM }))

    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'started', downloadIds: ['song-1'] })
    expect(searches.length).toBeGreaterThan(0)

    rows.set(
      'request-2',
      requestRecord({ id: 'request-2', mediaKey: 'musicbrainz:recording:11111111-1111-4111-8111-111111111111' }),
    )
    searches.length = 0
    expect(await fulfilRequest(deps, env, 'request-2')).toEqual({ kind: 'started', downloadIds: ['song-download'] })
    expect(fulfilSongRequest).toHaveBeenCalledOnce()
    // A song is never searched on the indexers.
    expect(searches).toEqual([])
  })

  it('fetches an album from the music connectors when the instance has no music indexer', async () => {
    vi.mocked(fulfilAlbumFromSources).mockResolvedValueOnce({ kind: 'started', downloadIds: ['song-1'] })
    const { deps, rows } = createDeps({ indexers: [indexer('video-only', { mediaKinds: ['video'] })] })
    rows.set('request-1', requestRecord({ mediaKey: ALBUM }))
    expect(await fulfilRequest(deps, env, 'request-1')).toEqual({ kind: 'started', downloadIds: ['song-1'] })
  })
})
