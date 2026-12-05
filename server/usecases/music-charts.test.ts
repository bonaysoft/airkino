import { MUSIC_CHART_GENRES, MUSIC_DISCOVER_RAIL_GENRES, SPOTIFY_CHART_COUNTRIES } from '@shared/music-charts'
import type { MusicChartItem, ResourcePage } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { holdMetadataCooldown } from './metadata-cooldown'
import {
  CORE_MUSIC_CHART_SNAPSHOTS,
  MUSIC_CHART_FRESHNESS_MS,
  MUSIC_CHART_SNAPSHOT_SIZE,
  readCountryMusicChart,
  readKeptChartSnapshot,
  readMusicChart,
  readNewMusicReleases,
  readSpotifyChart,
  refreshMusicChartSnapshots,
} from './music-charts'
import {
  type DispatchLanesRepo,
  type InstanceSettingsRepo,
  type MusicChartSnapshotRecord,
  type MusicChartSnapshotsRepo,
  MusicProviderError,
} from './ports'
import { MetadataBusyError } from './resource-errors'

const PAGE: ResourcePage<MusicChartItem> = { results: [], page: 1, totalPages: 1, totalResults: 0 }
const query = { kind: 'albums', genreId: 0, page: 1, pageSize: 20 } as const

function depsWith(listed: string[], chart = vi.fn(async (): Promise<ResourcePage<MusicChartItem>> => PAGE)) {
  return {
    chart,
    deps: {
      musicCharts: { chart, newReleases: vi.fn(async () => PAGE) },
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta/v1/${provider}`,
        providers: async () => listed,
        batch: async () => [],
      } as never,
    },
  }
}

describe('music charts [spec: music/charts-from-deezer]', () => {
  it('reads Deezer while AirMeta serves it', async () => {
    const { deps, chart } = depsWith(['deezer'])
    await expect(readMusicChart(deps, query)).resolves.toEqual(PAGE)
    await expect(readNewMusicReleases(deps, { page: 1, pageSize: 20 })).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(query)
  })

  it('reads nothing when AirMeta does not serve Deezer', async () => {
    const { deps, chart } = depsWith(['musicbrainz'])
    await expect(readMusicChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'DEEZER_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = depsWith(
      ['deezer'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const error = await readMusicChart(deps, query).catch((caught) => caught)
    expect(error).toBeInstanceOf(MusicProviderError)
    expect(error).toMatchObject({ status: 502, code: 'DEEZER_FAILED' })
  })
})

describe('country music charts [spec: music/charts-by-country]', () => {
  const country = { country: 'cn', kind: 'albums', page: 1, pageSize: 20 } as const
  function countryDeps(listed: string[], chart = vi.fn(async () => PAGE)) {
    return { chart, deps: { ...depsWith(listed).deps, musicCountryCharts: { chart } } }
  }

  it('reads Apple Music while AirMeta serves it', async () => {
    const { deps, chart } = countryDeps(['applemusic'])
    await expect(readCountryMusicChart(deps, country)).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(country)
  })

  it('reads nothing when AirMeta does not serve Apple Music', async () => {
    const { deps, chart } = countryDeps(['deezer'])
    await expect(readCountryMusicChart(deps, country)).rejects.toMatchObject({
      status: 503,
      code: 'APPLE_MUSIC_UNAVAILABLE',
    })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = countryDeps(
      ['applemusic'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(readCountryMusicChart(deps, country)).rejects.toMatchObject({
      status: 502,
      code: 'APPLE_MUSIC_FAILED',
    })
  })
})

describe('Spotify music charts [spec: music/charts-spotify-by-country]', () => {
  const query = { country: 'jp', page: 1, pageSize: 20 }
  function spotifyDeps(listed: string[], chart = vi.fn(async () => PAGE)) {
    const covers = vi.fn(async ({ songs }: { songs: { item: unknown }[] }) => songs.map((song) => song.item))
    return { chart, covers, deps: { ...depsWith(listed).deps, spotifyCharts: { chart, covers } as never } }
  }

  it('reads kworb.net while AirMeta serves it, with Deezer and Apple Music covers while each can be read', async () => {
    const both = spotifyDeps(['kworb', 'deezer'])
    await expect(readSpotifyChart(both.deps, query)).resolves.toEqual(PAGE)
    expect(both.chart).toHaveBeenCalledWith(query)
    expect(both.covers).toHaveBeenCalledWith({ country: 'jp', songs: [], withDeezer: true, withAppleMusic: false })
    const apple = spotifyDeps(['kworb', 'applemusic'])
    await readSpotifyChart(apple.deps, query)
    expect(apple.covers).toHaveBeenCalledWith(expect.objectContaining({ withDeezer: false, withAppleMusic: true }))
  })

  it('reads nothing when AirMeta does not serve kworb.net', async () => {
    const { deps, chart } = spotifyDeps(['deezer'])
    await expect(readSpotifyChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'KWORB_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = spotifyDeps(
      ['kworb'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(readSpotifyChart(deps, query)).rejects.toMatchObject({ status: 502, code: 'KWORB_FAILED' })
  })
})

const MBID = {
  recording: 'f1a6a40f-78f5-4918-968d-f64363bae94c',
  releaseGroup: '48117b90-a16e-34ca-a514-19c702df1158',
  artist: '056e4f3e-d505-4dad-8ec1-d04f521cbb56',
}

function entry(provider: MusicChartItem['provider'], resourceType: MusicChartItem['resourceType'], pageKey: string) {
  return {
    mediaKey: pageKey,
    provider,
    resourceType,
    pageKey,
    title: `${pageKey} title`,
    artist: resourceType === 'artist' ? null : 'Daft Punk',
    albumTitle: null,
    releaseType: null,
    releaseDate: null,
    explicit: false,
    imageUrl: null,
    thumbnailUrl: null,
    standing: null,
  } satisfies MusicChartItem
}

const pageOf = (results: MusicChartItem[]) => ({ results, page: 1, totalPages: 1, totalResults: results.length })

describe('chart entries by their MusicBrainz ids [spec: music/chart-links-by-id]', () => {
  const matched = { musicbrainz: MBID, title: null, artist: null }

  it('keys each entry by the MusicBrainz id AirMeta matched it to, read in one batch, else by its source id', async () => {
    const items = [
      entry('deezer', 'track', 'deezer:track:3135556'),
      entry('deezer', 'album', 'deezer:album:302127'),
      entry('deezer', 'artist', 'deezer:artist:27'),
      entry('deezer', 'track', 'deezer:track:9'),
      entry('deezer', 'album', 'deezer:album:10'),
    ]
    const match = vi.fn(async () => [matched, matched, matched, { musicbrainz: null, title: null, artist: null }, null])
    const deps = {
      ...depsWith(
        ['deezer'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
    }
    const page = await readMusicChart(deps, query)
    expect(match).toHaveBeenCalledTimes(1)
    expect(match).toHaveBeenCalledWith([
      { source: 'deezer', type: 'track', id: '3135556', title: 'deezer:track:3135556 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'album', id: '302127', title: 'deezer:album:302127 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'artist', id: '27', title: 'deezer:artist:27 title' },
      { source: 'deezer', type: 'track', id: '9', title: 'deezer:track:9 title', artist: 'Daft Punk' },
      { source: 'deezer', type: 'album', id: '10', title: 'deezer:album:10 title', artist: 'Daft Punk' },
    ])
    expect(page.results.map((item) => item.pageKey)).toEqual([
      `musicbrainz:recording:${MBID.recording}`,
      `musicbrainz:release-group:${MBID.releaseGroup}`,
      `musicbrainz:artist:${MBID.artist}`,
      'deezer:track:9',
      'deezer:album:10',
    ])
    const releases = await readNewMusicReleases(deps, { page: 1, pageSize: 20 })
    expect(releases.results).toEqual([])
  })

  it("keys Apple Music's entries likewise, and shows the chart while AirMeta cannot match", async () => {
    const items = [entry('applemusic', 'album', 'applemusic:album:1')]
    const chart = vi.fn(async () => pageOf(items))
    const base = depsWith(['applemusic']).deps
    const matchedDeps = { ...base, musicCountryCharts: { chart }, musicIds: { match: vi.fn(async () => [matched]) } }
    const country = { country: 'us', kind: 'albums', page: 1, pageSize: 20 } as const
    expect((await readCountryMusicChart(matchedDeps, country)).results[0]?.pageKey).toBe(
      `musicbrainz:release-group:${MBID.releaseGroup}`,
    )
    const failing = {
      ...matchedDeps,
      musicIds: {
        match: vi.fn(async () => {
          throw new Error('AirMeta down')
        }),
      },
    }
    expect((await readCountryMusicChart(failing, country)).results[0]?.pageKey).toBe('applemusic:album:1')
    const without = { ...base, musicCountryCharts: { chart } }
    expect((await readCountryMusicChart(without, country)).results[0]?.pageKey).toBe('applemusic:album:1')
  })

  it("matches a Spotify chart's songs by Spotify id and hands the cover step each song's album", async () => {
    const songs = [
      entry('kworb', 'track', 'spotify:track:4GvJskA0Jn4NorP2YWxuaf'),
      entry('kworb', 'track', 'spotify:track:5GvJskA0Jn4NorP2YWxuaf'),
    ]
    const covers = vi.fn(async ({ songs }: { songs: { item: MusicChartItem }[] }) => songs.map((song) => song.item))
    const match = vi.fn(async () => [matched, null])
    const deps = {
      ...depsWith(['kworb']).deps,
      spotifyCharts: { chart: vi.fn(async () => pageOf(songs)), covers },
      musicIds: { match },
    }
    const page = await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })
    expect(match).toHaveBeenCalledTimes(1)
    expect((match.mock.calls as unknown[][])[0]?.[0]).toMatchObject([
      { source: 'spotify', type: 'track', id: '4GvJskA0Jn4NorP2YWxuaf' },
      { source: 'spotify', type: 'track', id: '5GvJskA0Jn4NorP2YWxuaf' },
    ])
    expect(covers.mock.calls[0]?.[0].songs).toMatchObject([
      { item: { pageKey: `musicbrainz:recording:${MBID.recording}` }, releaseGroup: MBID.releaseGroup },
      { item: { pageKey: 'spotify:track:5GvJskA0Jn4NorP2YWxuaf' }, releaseGroup: null },
    ])
    expect(page.results.map((item) => item.pageKey)).toEqual([
      `musicbrainz:recording:${MBID.recording}`,
      'spotify:track:5GvJskA0Jn4NorP2YWxuaf',
    ])
    // A cover step that fails leaves the songs without covers rather than the chart unread.
    covers.mockRejectedValueOnce(new Error('AirMeta down'))
    expect((await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })).results).toHaveLength(2)
  })

  it('asks nothing for an entry whose key names no source AirMeta maps', async () => {
    const match = vi.fn(async () => [])
    const items = [entry('deezer', 'track', 'other:track:1')]
    const deps = {
      ...depsWith(
        ['deezer'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
    }
    expect((await readMusicChart(deps, query)).results[0]?.pageKey).toBe('other:track:1')
    expect(match).not.toHaveBeenCalled()
  })
})

describe('artist photos on a chart [spec: music/artist-photo-deezer-first]', () => {
  it("keeps Deezer's photo, and shows fanart.tv's only for a matched artist Deezer has none of", async () => {
    const withPhoto = { ...entry('deezer', 'artist', 'deezer:artist:1'), thumbnailUrl: 'https://cdn/1.jpg' }
    const items = [
      withPhoto,
      entry('deezer', 'artist', 'deezer:artist:2'),
      entry('deezer', 'artist', 'deezer:artist:3'),
    ]
    const other = { ...MBID, artist: '9fff2f8a-21e6-47de-a2b8-7f449929d43f' }
    const match = vi.fn(async () => [
      { musicbrainz: MBID, title: null, artist: null },
      { musicbrainz: other, title: null, artist: null },
      null,
    ])
    const fanartArtist = vi.fn(async (_target: unknown, mbid: string) => ({
      backgroundUrl: null,
      photoUrl: `https://fanart/${mbid}.jpg`,
    }))
    const deps = {
      ...depsWith(
        ['deezer', 'fanart'],
        vi.fn(async () => pageOf(items)),
      ).deps,
      musicIds: { match },
      metadataSettingsRepo: { listAddons: async () => [] } as never,
      metadataAddons: { fanartArtist } as never,
    }
    const page = await readMusicChart(deps, { ...query, kind: 'artists' })
    expect(page.results.map((item) => item.thumbnailUrl)).toEqual([
      'https://cdn/1.jpg',
      `https://fanart/${other.artist}.jpg`,
      null,
    ])
    expect(fanartArtist).toHaveBeenCalledTimes(1)
  })
})

function inMemorySnapshots(): MusicChartSnapshotsRepo & { store: Map<string, MusicChartSnapshotRecord> } {
  const store = new Map<string, MusicChartSnapshotRecord>()
  const k = (chartId: string, scope: string) => `${chartId}:${scope}`
  return {
    store,
    async get({ chartId, scope }) {
      return store.get(k(chartId, scope)) ?? null
    },
    async listDue(now, limit, readSince, core) {
      const coreKeys = new Set(core.map(({ chartId, scope }) => k(chartId, scope)))
      return [...store.values()]
        .filter(
          (row) =>
            row.nextRefreshAt <= now &&
            ((row.lastReadAt ?? -Infinity) >= readSince || coreKeys.has(k(row.chartId, row.scope))),
        )
        .sort((a, b) => a.nextRefreshAt - b.nextRefreshAt)
        .slice(0, limit)
    },
    async enqueue({ chartId, scope }, id, now) {
      const key = k(chartId, scope)
      const existing = store.get(key)
      if (existing) existing.lastReadAt = now
      else
        store.set(key, {
          id,
          chartId,
          scope,
          entries: [],
          totalResults: 0,
          refreshedAt: null,
          nextRefreshAt: now,
          lastReadAt: now,
          lastErrorAt: null,
          consecutiveFailures: 0,
        })
    },
    async markRead({ chartId, scope }, now) {
      const row = store.get(k(chartId, scope))
      if (row) row.lastReadAt = now
    },
    async save({ id, chartId, scope, entries, totalResults, refreshedAt, nextRefreshAt, lastReadAt }) {
      store.set(k(chartId, scope), {
        id,
        chartId,
        scope,
        entries,
        totalResults,
        refreshedAt,
        lastReadAt: lastReadAt ?? store.get(k(chartId, scope))?.lastReadAt ?? null,
        nextRefreshAt,
        lastErrorAt: null,
        consecutiveFailures: 0,
      })
    },
    async recordFailure({ id, chartId, scope, nextRefreshAt, failedAt, lastReadAt }) {
      const current = store.get(k(chartId, scope))
      store.set(k(chartId, scope), {
        ...(current ?? { id, chartId, scope, refreshedAt: null, entries: [], totalResults: 0 }),
        lastReadAt: lastReadAt ?? current?.lastReadAt ?? null,
        lastErrorAt: failedAt,
        consecutiveFailures: (current?.consecutiveFailures ?? 0) + 1,
        nextRefreshAt,
      })
    },
  }
}

function inMemorySettings(): InstanceSettingsRepo {
  const values = new Map<string, string>()
  return {
    async getMany(keys) {
      return Object.fromEntries(keys.flatMap((key) => (values.has(key) ? [[key, values.get(key) as string]] : [])))
    },
    async getOrInsert(key, value) {
      if (!values.has(key)) values.set(key, value)
      return values.get(key) as string
    },
    async set(key, value) {
      values.set(key, value)
    },
    async extendMetadataCooldown(until) {
      const current = Number(values.get('metadata_busy_until') ?? '0')
      if (!Number.isFinite(current) || until > current) values.set('metadata_busy_until', String(until))
    },
    async delete(keys) {
      for (const key of keys) values.delete(key)
    },
  }
}

function inMemoryLanes(): DispatchLanesRepo {
  let activeOwner: string | null = null
  let expiresAt: string | null = null
  return {
    async acquire(key, owner, acquiredAt, leaseExpiresAt) {
      if (activeOwner && expiresAt && expiresAt > acquiredAt) {
        return {
          acquired: false,
          lane: { key, leaseOwner: activeOwner, leaseExpiresAt: expiresAt, nextAllowedAt: null, updatedAt: acquiredAt },
        }
      }
      activeOwner = owner
      expiresAt = leaseExpiresAt
      return {
        acquired: true,
        lane: { key, leaseOwner: owner, leaseExpiresAt, nextAllowedAt: null, updatedAt: acquiredAt },
      }
    },
    async release(_key, owner) {
      if (activeOwner === owner) {
        activeOwner = null
        expiresAt = null
      }
    },
  }
}

describe('music chart snapshots and background refresh', () => {
  const NOW = Date.UTC(2026, 11, 5, 12, 0, 0)

  it('reads kept snapshots without asking AirMeta, and builds uncached charts once in one bounded pass', async () => {
    const repo = inMemorySnapshots()
    const providers = vi.fn(async () => ['deezer', 'applemusic', 'kworb'])
    const albums = Array.from({ length: 30 }, (_, index) => entry('deezer', 'album', `deezer:album:${index + 1}`))
    const chart = vi.fn(async () => pageOf(albums))
    const newReleases = vi.fn(async () => pageOf([entry('deezer', 'album', 'deezer:album:new')]))
    const countryChart = vi.fn(async () => pageOf([entry('applemusic', 'album', 'applemusic:album:1')]))
    const spotifyChart = vi.fn(async () => pageOf([entry('kworb', 'track', 'spotify:track:1')]))
    const covers = vi.fn(async ({ songs }: { songs: { item: MusicChartItem }[] }) =>
      songs.map((song) => ({ ...song.item, thumbnailUrl: 'https://cover.test/1.jpg' })),
    )
    const deps = {
      musicCharts: { chart, newReleases },
      musicCountryCharts: { chart: countryChart },
      spotifyCharts: { chart: spotifyChart, covers },
      metadataCloud: { baseUrl: (p: string) => `https://airmeta/v1/${p}`, providers, batch: async () => [] } as never,
      musicChartSnapshotsRepo: repo,
      instanceSettingsRepo: inMemorySettings(),
    }

    expect(await readKeptChartSnapshot(deps, { chartId: 'albums-top', scope: '0' })).toBeNull()

    // First view of an uncached chart builds a single bounded pass (50 entries) and keeps it.
    const first = await readMusicChart(deps, { kind: 'albums', genreId: 0, page: 1, pageSize: 20 })
    expect(first.results).toHaveLength(20)
    expect(first.totalResults).toBe(30)
    expect(first.totalPages).toBe(2)
    expect(chart).toHaveBeenCalledTimes(1)
    expect(chart).toHaveBeenCalledWith({ kind: 'albums', genreId: 0, page: 1, pageSize: MUSIC_CHART_SNAPSHOT_SIZE })
    expect(await readKeptChartSnapshot(deps, { chartId: 'albums-top', scope: '0' })).toHaveLength(30)

    // Subsequent views — different pages and page sizes — read only the kept snapshot, making 0 AirMeta calls.
    providers.mockClear()
    chart.mockClear()
    const second = await readMusicChart(deps, { kind: 'albums', genreId: 0, page: 2, pageSize: 20 })
    expect(second.results).toHaveLength(10)
    expect(second.results[0]?.mediaKey).toBe('deezer:album:21')
    expect(providers).not.toHaveBeenCalled()
    expect(chart).not.toHaveBeenCalled()

    // New releases, Apple Music country charts, and Spotify charts keep snapshots on first request too.
    await readNewMusicReleases(deps, { page: 1, pageSize: 10 })
    await readCountryMusicChart(deps, { country: 'us', kind: 'albums', page: 1, pageSize: 10 })
    const spotify = await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 10 })
    expect(spotify.results[0]?.thumbnailUrl).toBe('https://cover.test/1.jpg')
    expect(repo.store.get('albums-new:')?.nextRefreshAt).toBeGreaterThan(
      (repo.store.get('albums-new:')?.refreshedAt ?? 0) + MUSIC_CHART_FRESHNESS_MS['albums-top'],
    )
    providers.mockClear()
    newReleases.mockClear()
    countryChart.mockClear()
    spotifyChart.mockClear()
    covers.mockClear()
    await readNewMusicReleases(deps, { page: 1, pageSize: 5 })
    await readCountryMusicChart(deps, { country: 'us', kind: 'albums', page: 1, pageSize: 1 })
    await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 1 })
    expect(providers).not.toHaveBeenCalled()
    expect(newReleases).not.toHaveBeenCalled()
    expect(countryChart).not.toHaveBeenCalled()
    expect(spotifyChart).not.toHaveBeenCalled()
    expect(covers).not.toHaveBeenCalled()
  })

  it('keeps pages beyond the shared prefix without cutting off chart entries', async () => {
    const albums = Array.from({ length: 73 }, (_, index) => entry('deezer', 'album', `deezer:album:${index + 1}`))
    const chart = vi.fn(async ({ page, pageSize }: { page: number; pageSize: number }) => ({
      results: albums.slice((page - 1) * pageSize, page * pageSize),
      page,
      totalPages: Math.ceil(albums.length / pageSize),
      totalResults: albums.length,
    }))
    const { deps } = depsWith(['deezer'])
    const chartDeps = {
      ...deps,
      musicCharts: { chart, newReleases: vi.fn(async () => PAGE) },
      musicChartSnapshotsRepo: inMemorySnapshots(),
    }
    expect(await readMusicChart(chartDeps, query)).toMatchObject({ totalResults: 73, totalPages: 4 })
    const thirdPage = { ...query, page: 3 }
    const first = await readMusicChart(chartDeps, thirdPage)
    expect(first.results.map((item) => item.mediaKey)).toEqual(albums.slice(40, 60).map((item) => item.mediaKey))
    expect(await readMusicChart(chartDeps, thirdPage)).toEqual(first)
    expect(chart).toHaveBeenCalledTimes(2)
  })

  it('retains only supported in-range deep pages and refreshes them only after recent reads', async () => {
    const repo = inMemorySnapshots()
    const chart = vi.fn(async () => ({ ...PAGE, totalResults: 100 }))
    const { deps } = depsWith(['deezer'], chart)
    const chartDeps = { ...deps, musicChartSnapshotsRepo: repo }
    const deepPage = { ...query, page: 3 }
    const before = Date.now()
    await readMusicChart(chartDeps, { ...deepPage, page: 100 })
    await readMusicChart(chartDeps, { ...deepPage, pageSize: 21 })
    expect(repo.store.size).toBe(0)
    await readMusicChart(chartDeps, deepPage)
    await readMusicChart(chartDeps, deepPage)
    expect(repo.store.size).toBe(1)
    expect(chart).toHaveBeenCalledTimes(3)

    const recent = await refreshMusicChartSnapshots(chartDeps, { now: () => before + 2 * 86_400_000, core: [] })
    expect(recent.refreshed).toBe(1)
    const inactive = await refreshMusicChartSnapshots(chartDeps, { now: () => before + 15 * 86_400_000, core: [] })
    expect(inactive.refreshed).toBe(0)
    expect(chart).toHaveBeenCalledTimes(4)
  })

  it('remembers a failed first view and retries after the window', async () => {
    const chart = vi.fn(async () => {
      throw new Error('offline')
    })
    const { deps } = depsWith(['deezer'], chart)
    const repo = inMemorySnapshots()
    const chartDeps = { ...deps, musicChartSnapshotsRepo: repo }
    await expect(readMusicChart(chartDeps, query)).rejects.toThrow('offline')
    await expect(readMusicChart(chartDeps, query)).resolves.toMatchObject({ results: [], totalResults: 0 })
    expect(chart).toHaveBeenCalledTimes(1)
    const retry = repo.store.get('albums-top:0')?.nextRefreshAt ?? 0
    const result = await refreshMusicChartSnapshots(chartDeps, { now: () => retry, core: [] })
    expect(result.failed).toBe(1)
    expect(repo.store.get('albums-top:0')?.nextRefreshAt).toBe(retry + 2 * 3_600_000)
    expect(chart).toHaveBeenCalledTimes(2)
  })

  it('backs off a failed cold chart and lets the next core chart refresh', async () => {
    const chart = vi.fn(async ({ genreId }: { genreId: number }) => {
      if (genreId === 0) throw new Error('offline')
      return PAGE
    })
    const { deps } = depsWith(['deezer'])
    const chartDeps = {
      ...deps,
      musicCharts: { ...deps.musicCharts, chart },
      musicChartSnapshotsRepo: inMemorySnapshots(),
    }
    const now = Date.now()
    const options = {
      now: () => now,
      limit: 1,
      core: [
        { chartId: 'albums-top' as const, scope: '0' },
        { chartId: 'albums-top' as const, scope: '1' },
      ],
    }
    expect((await refreshMusicChartSnapshots(chartDeps, options)).failed).toBe(1)
    expect((await refreshMusicChartSnapshots(chartDeps, options)).refreshed).toBe(1)
    expect((await readMusicChart(chartDeps, query)).results).toEqual([])
    expect(chart.mock.calls.map(([input]) => input.genreId)).toEqual([0, 1])
  })

  it('bounds each refresh run, orders oldest due first, and follows each chart cadence', async () => {
    const repo = inMemorySnapshots()
    const built: string[] = []
    const deps = {
      musicCharts: {
        chart: vi.fn(async (q: { kind: string; genreId: number }) => {
          built.push(`${q.kind}:${q.genreId}`)
          return pageOf([entry('deezer', 'album', `deezer:album:${q.genreId}`)])
        }),
        newReleases: vi.fn(async () => {
          built.push('new')
          return pageOf([entry('deezer', 'album', 'deezer:album:new')])
        }),
      },
      musicCountryCharts: {
        chart: vi.fn(async (q: { country: string; kind: string }) => {
          built.push(`apple:${q.kind}:${q.country}`)
          return pageOf([entry('applemusic', 'album', `applemusic:album:${q.country}`)])
        }),
      },
      spotifyCharts: {
        chart: vi.fn(async (q: { country: string }) => {
          built.push(`spotify:${q.country}`)
          return pageOf([entry('kworb', 'track', `spotify:track:${q.country}`)])
        }),
        covers: vi.fn(async ({ songs }: { songs: { item: MusicChartItem }[] }) => songs.map((s) => s.item)),
      },
      metadataCloud: {
        baseUrl: (p: string) => `https://airmeta/v1/${p}`,
        providers: async () => ['deezer', 'applemusic', 'kworb'],
        batch: async () => [],
      } as never,
      musicChartSnapshotsRepo: repo,
      dispatchLanesRepo: inMemoryLanes(),
      instanceSettingsRepo: inMemorySettings(),
    }

    const core = [
      { chartId: 'albums-new' as const, scope: '' },
      { chartId: 'albums-top' as const, scope: '0' },
      { chartId: 'songs-top' as const, scope: '0' },
      { chartId: 'artists-top' as const, scope: '0' },
      { chartId: 'albums-country' as const, scope: 'us' },
      { chartId: 'songs-country' as const, scope: 'cn' },
      { chartId: 'songs-spotify' as const, scope: 'jp' },
    ]
    let clock = NOW
    const first = await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 3, core })
    expect(first).toEqual({ refreshed: 3, failed: 0, acquired: true, coolingDown: false })
    expect(built).toEqual(['new', 'albums:0', 'tracks:0'])
    expect(repo.store.get('albums-new:')?.nextRefreshAt).toBe(NOW + MUSIC_CHART_FRESHNESS_MS['albums-new'])
    expect(repo.store.get('albums-top:0')?.nextRefreshAt).toBe(NOW + MUSIC_CHART_FRESHNESS_MS['albums-top'])

    const second = await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 3, core })
    expect(second).toEqual({ refreshed: 3, failed: 0, acquired: true, coolingDown: false })
    expect(built).toEqual(['new', 'albums:0', 'tracks:0', 'artists:0', 'apple:albums:us', 'apple:songs:cn'])

    const third = await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 3, core })
    expect(third).toEqual({ refreshed: 1, failed: 0, acquired: true, coolingDown: false })
    expect(built.at(-1)).toBe('spotify:jp')

    // All snapshots are fresh: another run does nothing.
    built.length = 0
    expect(await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 3, core })).toEqual({
      refreshed: 0,
      failed: 0,
      acquired: true,
      coolingDown: false,
    })
    expect(built).toEqual([])

    // After 1 day, daily charts are due while weekly new releases stays fresh.
    clock = NOW + MUSIC_CHART_FRESHNESS_MS['albums-top']
    const nextDay = await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 10, core })
    expect(nextDay).toEqual({ refreshed: 6, failed: 0, acquired: true, coolingDown: false })
    expect(built).not.toContain('new')

    // Without a repo or with limit 0, no work runs.
    expect(await refreshMusicChartSnapshots({}, { now: () => clock })).toEqual({
      refreshed: 0,
      failed: 0,
      acquired: false,
      coolingDown: false,
    })
    expect(await refreshMusicChartSnapshots(deps, { now: () => clock, limit: 0, core })).toEqual({
      refreshed: 0,
      failed: 0,
      acquired: true,
      coolingDown: false,
    })
  })

  it('runs only one refresh at a time via its lane lease and releases it after finishing', async () => {
    const repo = inMemorySnapshots()
    const lanes = inMemoryLanes()
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    let releaseChart!: () => void
    const blocking = new Promise<void>((resolve) => {
      releaseChart = resolve
    })
    const chart = vi.fn(async () => {
      markStarted()
      await blocking
      return pageOf([entry('deezer', 'album', 'deezer:album:1')])
    })
    const deps = {
      musicCharts: { chart, newReleases: vi.fn(async () => PAGE) },
      metadataCloud: {
        baseUrl: (p: string) => `https://airmeta/v1/${p}`,
        providers: async () => ['deezer'],
        batch: async () => [],
      } as never,
      musicChartSnapshotsRepo: repo,
      dispatchLanesRepo: lanes,
    }
    const core = [{ chartId: 'albums-top' as const, scope: '0' }]
    const firstRun = refreshMusicChartSnapshots(deps, { now: () => NOW, limit: 1, core })
    await started
    const concurrent = await refreshMusicChartSnapshots(deps, { now: () => NOW, limit: 1, core })
    expect(concurrent).toEqual({ refreshed: 0, failed: 0, acquired: false, coolingDown: false })
    expect(chart).toHaveBeenCalledTimes(1)

    releaseChart()
    expect(await firstRun).toEqual({ refreshed: 1, failed: 0, acquired: true, coolingDown: false })

    // After release, a later run can acquire the lease again.
    const after = await refreshMusicChartSnapshots(deps, {
      now: () => NOW + MUSIC_CHART_FRESHNESS_MS['albums-top'],
      limit: 1,
      core,
    })
    expect(after).toEqual({ refreshed: 1, failed: 0, acquired: true, coolingDown: false })
  })

  it('yields to AC1 cooldown before starting, mid-run on 429/busy, and backs off on non-busy failures', async () => {
    const repo = inMemorySnapshots()
    const settings = inMemorySettings()
    let clock = NOW
    const chart = vi.fn(async (q: { genreId: number }) => {
      if (q.genreId === 1) throw new MetadataBusyError(90)
      if (q.genreId === 2) throw new MusicProviderError('rate limited', 429, 'DEEZER_FAILED')
      if (q.genreId === 3) throw new MusicProviderError('down', 502, 'DEEZER_FAILED')
      return pageOf([entry('deezer', 'album', `deezer:album:${q.genreId}`)])
    })
    const deps = {
      musicCharts: { chart, newReleases: vi.fn(async () => PAGE) },
      metadataCloud: {
        baseUrl: (p: string) => `https://airmeta/v1/${p}`,
        providers: async () => ['deezer'],
        batch: async () => [],
      } as never,
      musicChartSnapshotsRepo: repo,
      dispatchLanesRepo: inMemoryLanes(),
      instanceSettingsRepo: settings,
    }

    // Active cooldown skips the entire run with 0 reads.
    await holdMetadataCooldown({ instanceSettingsRepo: settings }, 60, clock)
    const skipped = await refreshMusicChartSnapshots(deps, {
      now: () => clock,
      limit: 4,
      core: [{ chartId: 'albums-top', scope: '0' }],
    })
    expect(skipped).toEqual({ refreshed: 0, failed: 0, acquired: false, coolingDown: true })
    expect(chart).not.toHaveBeenCalled()

    // Once cooldown ends, hitting MetadataBusyError mid-run records cooldown and stops immediately.
    clock += 60_000
    const midBusy = await refreshMusicChartSnapshots(deps, {
      now: () => clock,
      limit: 4,
      core: [
        { chartId: 'albums-top', scope: '0' },
        { chartId: 'albums-top', scope: '1' },
        { chartId: 'albums-top', scope: '4' },
      ],
    })
    expect(midBusy).toEqual({ refreshed: 1, failed: 0, acquired: true, coolingDown: true })
    expect(chart).toHaveBeenCalledTimes(2)
    expect(repo.store.has('albums-top:4')).toBe(false)

    // A provider-local 429 does not extend the AirMeta-wide cooldown.
    clock += 90_000
    chart.mockClear()
    const busy429 = await refreshMusicChartSnapshots(deps, {
      now: () => clock,
      limit: 4,
      core: [
        { chartId: 'albums-top', scope: '2' },
        { chartId: 'albums-top', scope: '7' },
      ],
    })
    expect(busy429).toEqual({ refreshed: 1, failed: 1, acquired: true, coolingDown: false })
    expect(chart).toHaveBeenCalledTimes(2)

    // Non-busy failure on an existing due snapshot records backoff and continues to the next chart.
    await repo.save({
      id: 'existing-3',
      lastReadAt: NOW,
      chartId: 'albums-top',
      scope: '3',
      entries: [entry('deezer', 'album', 'deezer:album:old')],
      totalResults: 1,
      refreshedAt: NOW - 10_000,
      nextRefreshAt: NOW,
      now: NOW - 10_000,
    })
    const withFailure = await refreshMusicChartSnapshots(deps, {
      now: () => clock,
      limit: 4,
      core: [{ chartId: 'albums-top', scope: '4' }],
    })
    expect(withFailure).toEqual({ refreshed: 1, failed: 1, acquired: true, coolingDown: false })
    const failedRow = repo.store.get('albums-top:3')
    expect(failedRow?.consecutiveFailures).toBe(1)
    expect(failedRow?.nextRefreshAt).toBe(clock + 60 * 60 * 1000)

    // Keep a completed build before yielding to the cooldown.
    const busyInBatch = vi.fn(async () => {
      await holdMetadataCooldown({ instanceSettingsRepo: settings }, 120, clock)
      return pageOf([entry('deezer', 'album', 'deezer:album:5')])
    })
    const afterBatchBusy = await refreshMusicChartSnapshots(
      { ...deps, musicCharts: { chart: busyInBatch, newReleases: vi.fn(async () => PAGE) } },
      {
        now: () => clock,
        limit: 4,
        core: [
          { chartId: 'albums-top', scope: '5' },
          { chartId: 'albums-top', scope: '6' },
        ],
      },
    )
    expect(afterBatchBusy).toEqual({ refreshed: 1, failed: 0, acquired: true, coolingDown: true })
    expect(busyInBatch).toHaveBeenCalledTimes(1)
    expect(repo.store.has('albums-top:5')).toBe(true)
    expect(repo.store.has('albums-top:6')).toBe(false)
  })

  it('propagates MetadataBusyError from id matching and Spotify cover resolution', async () => {
    const busy = new MetadataBusyError(45)
    const depsWithBusyIds = {
      ...depsWith(
        ['deezer'],
        vi.fn(async () => pageOf([entry('deezer', 'album', 'deezer:album:1')])),
      ).deps,
      musicIds: {
        match: vi.fn(async () => {
          throw busy
        }),
      },
    }
    await expect(readMusicChart(depsWithBusyIds, query)).rejects.toBe(busy)

    const depsWithBusyCovers = {
      ...depsWith(['kworb']).deps,
      spotifyCharts: {
        chart: vi.fn(async () => pageOf([entry('kworb', 'track', 'spotify:track:1')])),
        covers: vi.fn(async () => {
          throw busy
        }),
      },
    }
    await expect(readSpotifyChart(depsWithBusyCovers, { country: 'jp', page: 1, pageSize: 20 })).rejects.toBe(busy)
  })
})

it('warms the global and genre rails from every Discover tab', () => {
  expect(CORE_MUSIC_CHART_SNAPSHOTS).toContainEqual({ chartId: 'albums-new', scope: '' })
  expect(CORE_MUSIC_CHART_SNAPSHOTS).toContainEqual({ chartId: 'songs-country', scope: 'cn' })
  for (const scope of SPOTIFY_CHART_COUNTRIES) {
    expect(CORE_MUSIC_CHART_SNAPSHOTS).toContainEqual({ chartId: 'songs-spotify', scope })
  }
  for (const kind of ['albums', 'songs', 'artists'] as const) {
    const chartId = `${kind}-top`
    expect(CORE_MUSIC_CHART_SNAPSHOTS).toContainEqual({ chartId, scope: '0' })
    for (const genre of MUSIC_CHART_GENRES.filter(({ key }) => MUSIC_DISCOVER_RAIL_GENRES[kind].includes(key))) {
      expect(CORE_MUSIC_CHART_SNAPSHOTS).toContainEqual({ chartId, scope: String(genre.id) })
    }
  }
})

it('spends one cold fifty-entry chart per refresh when the next would exceed sixty reads', async () => {
  const { deps, chart } = depsWith(['deezer'])
  const result = await refreshMusicChartSnapshots(
    { ...deps, musicChartSnapshotsRepo: inMemorySnapshots() },
    {
      core: [
        { chartId: 'albums-top', scope: '0' },
        { chartId: 'songs-top', scope: '0' },
      ],
    },
  )
  expect(result.refreshed).toBe(1)
  expect(chart).toHaveBeenCalledTimes(1)
})

it('queues first use during cooldown and keeps a build that completes after a new cooldown starts', async () => {
  const instanceSettingsRepo = inMemorySettings()
  const musicChartSnapshotsRepo = inMemorySnapshots()
  const dispatchLanesRepo = inMemoryLanes()
  const entryPage = pageOf([entry('deezer', 'album', 'deezer:album:1')])
  const chart = vi.fn(async () => {
    await holdMetadataCooldown({ instanceSettingsRepo }, 60, Date.now())
    return entryPage
  })
  const { deps } = depsWith(['deezer'], chart)
  const options = { ...deps, instanceSettingsRepo, musicChartSnapshotsRepo, dispatchLanesRepo }
  const first = await readMusicChart(options, query)
  expect(first.results).toEqual(entryPage.results)
  const other = { ...query, genreId: 132 }
  expect(await readMusicChart(options, other)).toMatchObject({ results: [], pending: true })
  expect(musicChartSnapshotsRepo.store.has('albums-top:132')).toBe(true)
  expect((await readMusicChart(options, query)).results).toEqual(first.results)
  expect(chart).toHaveBeenCalledTimes(1)
})

it('queues a busy build and yields to the same lane while a refresh owns it', async () => {
  const instanceSettingsRepo = inMemorySettings()
  const musicChartSnapshotsRepo = inMemorySnapshots()
  const dispatchLanesRepo = inMemoryLanes()
  const chart = vi.fn(async () => {
    throw new MetadataBusyError(60)
  })
  const { deps } = depsWith(['deezer'], chart)
  const options = { ...deps, instanceSettingsRepo, musicChartSnapshotsRepo, dispatchLanesRepo }
  const now = Date.now()
  const key = 'music-chart-snapshots'
  await dispatchLanesRepo.acquire(key, 'refresh', new Date(now).toISOString(), new Date(now + 60_000).toISOString())
  expect(await readMusicChart(options, query)).toMatchObject({ results: [], pending: true })
  expect(chart).not.toHaveBeenCalled()
  await dispatchLanesRepo.release(key, 'refresh', new Date(now).toISOString(), new Date(now).toISOString())
  expect(await readMusicChart(options, query)).toMatchObject({ results: [], pending: true })
  expect(chart).toHaveBeenCalledTimes(1)
})
