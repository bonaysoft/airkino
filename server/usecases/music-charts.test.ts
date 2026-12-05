import type { MusicChartItem, ResourcePage } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import { holdMetadataCooldown } from './metadata-cooldown'
import {
  buildChartSnapshot,
  MUSIC_CHART_SNAPSHOT_SIZE,
  type MusicChartDeps,
  readKeptChartSnapshot,
  readMusicChart,
  readSpotifyChart,
  refreshMusicChartSnapshots,
} from './music-charts'
import {
  type DispatchLanesRepo,
  type InstanceSettingsRepo,
  type MusicChartQuery,
  type MusicChartSnapshotRecord,
  type MusicChartSnapshotsRepo,
  type MusicCountryChartQuery,
  MusicProviderError,
  type SpotifyChartQuery,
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

function buildDeezerChart(deps: MusicChartDeps, input: MusicChartQuery) {
  const chartId = input.kind === 'tracks' ? 'songs-top' : input.kind === 'artists' ? 'artists-top' : 'albums-top'
  return buildChartSnapshot(deps, { chartId, scope: `${input.genreId}:${input.page}:${input.pageSize}` })
}

function buildCountryChart(deps: MusicChartDeps, input: MusicCountryChartQuery) {
  const chartId = input.kind === 'songs' ? 'songs-country' : 'albums-country'
  return buildChartSnapshot(deps, { chartId, scope: `${input.country}:${input.page}:${input.pageSize}` })
}

function buildSpotifyChart(deps: MusicChartDeps, input: SpotifyChartQuery) {
  return buildChartSnapshot(deps, {
    chartId: 'songs-spotify',
    scope: `${input.country}:${input.page}:${input.pageSize}`,
  })
}

describe('music charts [spec: music/charts-from-deezer]', () => {
  it('reads Deezer while AirMeta serves it', async () => {
    const { deps, chart } = depsWith(['deezer'])
    await expect(buildDeezerChart(deps, query)).resolves.toEqual(PAGE)
    await expect(buildChartSnapshot(deps, { chartId: 'albums-new', scope: ':1:20' })).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(query)
  })

  it('reads nothing when AirMeta does not serve Deezer', async () => {
    const { deps, chart } = depsWith(['musicbrainz'])
    await expect(buildDeezerChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'DEEZER_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = depsWith(
      ['deezer'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const error = await buildDeezerChart(deps, query).catch((caught) => caught)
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
    await expect(buildCountryChart(deps, country)).resolves.toEqual(PAGE)
    expect(chart).toHaveBeenCalledWith(country)
  })

  it('reads nothing when AirMeta does not serve Apple Music', async () => {
    const { deps, chart } = countryDeps(['deezer'])
    await expect(buildCountryChart(deps, country)).rejects.toMatchObject({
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
    await expect(buildCountryChart(deps, country)).rejects.toMatchObject({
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
    await expect(buildSpotifyChart(both.deps, query)).resolves.toEqual(PAGE)
    expect(both.chart).toHaveBeenCalledWith(query)
    expect(both.covers).toHaveBeenCalledWith({ country: 'jp', songs: [], withDeezer: true, withAppleMusic: false })
    const apple = spotifyDeps(['kworb', 'applemusic'])
    await buildSpotifyChart(apple.deps, query)
    expect(apple.covers).toHaveBeenCalledWith(expect.objectContaining({ withDeezer: false, withAppleMusic: true }))
  })

  it('reads nothing when AirMeta does not serve kworb.net', async () => {
    const { deps, chart } = spotifyDeps(['deezer'])
    await expect(buildSpotifyChart(deps, query)).rejects.toMatchObject({ status: 503, code: 'KWORB_UNAVAILABLE' })
    expect(chart).not.toHaveBeenCalled()
  })

  it('reports an unreachable AirMeta as a provider failure', async () => {
    const { deps } = spotifyDeps(
      ['kworb'],
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    await expect(buildSpotifyChart(deps, query)).rejects.toMatchObject({ status: 502, code: 'KWORB_FAILED' })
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
    const page = await buildDeezerChart(deps, query)
    expect(match).toHaveBeenCalledTimes(1)
    expect(match).toHaveBeenCalledWith(
      [
        { source: 'deezer', type: 'track', id: '3135556', title: 'deezer:track:3135556 title', artist: 'Daft Punk' },
        { source: 'deezer', type: 'album', id: '302127', title: 'deezer:album:302127 title', artist: 'Daft Punk' },
        { source: 'deezer', type: 'artist', id: '27', title: 'deezer:artist:27 title' },
        { source: 'deezer', type: 'track', id: '9', title: 'deezer:track:9 title', artist: 'Daft Punk' },
        { source: 'deezer', type: 'album', id: '10', title: 'deezer:album:10 title', artist: 'Daft Punk' },
      ],
      { onBusy: expect.any(Function) },
    )
    expect(page.results.map((item) => item.pageKey)).toEqual([
      `musicbrainz:recording:${MBID.recording}`,
      `musicbrainz:release-group:${MBID.releaseGroup}`,
      `musicbrainz:artist:${MBID.artist}`,
      'deezer:track:9',
      'deezer:album:10',
    ])
    const releases = await buildChartSnapshot(deps, { chartId: 'albums-new', scope: ':1:20' })
    expect(releases.results).toEqual([])
  })

  it("keys Apple Music's entries likewise, and shows the chart while AirMeta cannot match", async () => {
    const items = [entry('applemusic', 'album', 'applemusic:album:1')]
    const chart = vi.fn(async () => pageOf(items))
    const base = depsWith(['applemusic']).deps
    const matchedDeps = { ...base, musicCountryCharts: { chart }, musicIds: { match: vi.fn(async () => [matched]) } }
    const country = { country: 'us', kind: 'albums', page: 1, pageSize: 20 } as const
    expect((await buildCountryChart(matchedDeps, country)).results[0]?.pageKey).toBe(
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
    expect((await buildCountryChart(failing, country)).results[0]?.pageKey).toBe('applemusic:album:1')
    const without = { ...base, musicCountryCharts: { chart } }
    expect((await buildCountryChart(without, country)).results[0]?.pageKey).toBe('applemusic:album:1')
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
    const page = await buildSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })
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
    expect((await buildSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 20 })).results).toHaveLength(2)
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
    expect((await buildDeezerChart(deps, query)).results[0]?.pageKey).toBe('other:track:1')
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
    const page = await buildDeezerChart(deps, { ...query, kind: 'artists' })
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
    async listDue(now, limit, readSince) {
      return [...store.values()]
        .filter((row) => row.nextRefreshAt <= now && (row.lastReadAt ?? -Infinity) >= readSince)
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
  const lanes = new Map<string, Awaited<ReturnType<DispatchLanesRepo['acquire']>>['lane']>()
  return {
    async acquire(key, owner, acquiredAt, leaseExpiresAt) {
      const active = lanes.get(key)
      if (
        active &&
        ((active.leaseExpiresAt && active.leaseExpiresAt > acquiredAt) ||
          (active.nextAllowedAt && active.nextAllowedAt > acquiredAt))
      )
        return { acquired: false, lane: active }
      const lane = { key, leaseOwner: owner, leaseExpiresAt, nextAllowedAt: null, updatedAt: acquiredAt }
      lanes.set(key, lane)
      return { acquired: true, lane }
    },
    async release(key, owner, nextAllowedAt, releasedAt) {
      if (lanes.get(key)?.leaseOwner === owner) {
        lanes.set(key, { key, leaseOwner: null, leaseExpiresAt: null, nextAllowedAt, updatedAt: releasedAt })
      }
    },
  }
}

describe('music chart snapshots and background refresh', () => {
  const key = { chartId: 'albums-top', scope: '0' } as const

  function fixture(chart = vi.fn(async () => PAGE)) {
    const { deps } = depsWith(['deezer', 'kworb', 'applemusic'], chart)
    const repo = inMemorySnapshots()
    const lanes = inMemoryLanes()
    const reads = vi.spyOn(repo, 'listDue')
    const acquire = vi.spyOn(lanes, 'acquire')
    const release = vi.spyOn(lanes, 'release')
    const instanceSettingsRepo = inMemorySettings()
    const work: (() => Promise<void>)[] = []
    const options = {
      ...deps,
      musicChartSnapshotsRepo: repo,
      dispatchLanesRepo: lanes,
      instanceSettingsRepo,
      defer: (run: () => Promise<void>) => work.push(run),
    }
    return { options, repo, work, chart, reads, acquire, release }
  }

  it('uses one query on an idle instance and ignores charts outside the read window', async () => {
    const { options, repo, reads, acquire, chart } = fixture()
    const now = Date.now()
    await repo.enqueue(key, 'old', now - 15 * 86_400_000)
    const readCooldown = vi.spyOn(options.instanceSettingsRepo, 'getMany')
    expect(await refreshMusicChartSnapshots(options, { now: () => now })).toMatchObject({ acquired: false })
    expect(reads).toHaveBeenCalledTimes(1)
    expect(acquire).not.toHaveBeenCalled()
    expect(readCooldown).not.toHaveBeenCalled()
    expect(chart).not.toHaveBeenCalled()
  })

  it('returns chart data without matching IDs and later serves it across page sizes', async () => {
    const item = entry('deezer', 'album', 'deezer:album:1')
    const { options, repo, work, chart } = fixture(vi.fn(async () => pageOf([item])))
    const match = vi.fn(async () => [])
    const deps = { ...options, musicIds: { match } }
    expect(await readKeptChartSnapshot(deps, key)).toBeNull()
    expect(await readMusicChart(deps, query)).toMatchObject({ results: [item] })
    expect(match).not.toHaveBeenCalled()
    expect(work).toHaveLength(0)
    expect(await repo.get(key)).toMatchObject({ refreshedAt: expect.any(Number), lastReadAt: expect.any(Number) })
    expect(chart).toHaveBeenCalledOnce()
    expect(chart).toHaveBeenCalledWith({ ...query, pageSize: MUSIC_CHART_SNAPSHOT_SIZE })
    expect(await readMusicChart(options, { ...query, pageSize: 50 })).toMatchObject({ results: [item] })
    expect(chart).toHaveBeenCalledOnce()
  })

  it('keeps the completed build when cooldown starts during the last read', async () => {
    const item = entry('deezer', 'album', 'deezer:album:1')
    const { options, chart } = fixture()
    chart.mockImplementation(async () => {
      await holdMetadataCooldown(options, 60, Date.now())
      return pageOf([item])
    })
    expect(await readMusicChart(options, query)).toMatchObject({ results: [item] })
    expect(await readKeptChartSnapshot(options, key)).toEqual([item])
    expect(await readMusicChart(options, query)).toMatchObject({ results: [item] })
  })

  it('backs off a busy chart, releases the lease, and exposes the failed state', async () => {
    const { options, repo, chart, release } = fixture(
      vi.fn(async () => {
        throw new MetadataBusyError(60)
      }),
    )
    const now = Date.now()
    await repo.enqueue(key, 'first', now)
    await repo.enqueue({ ...key, scope: '132' }, 'second', now + 1)
    const result = await refreshMusicChartSnapshots(options, { now: () => now + 1 })
    expect(result).toEqual({ refreshed: 0, failed: 1, acquired: true, coolingDown: true })
    expect(await repo.get(key)).toMatchObject({ consecutiveFailures: 1, nextRefreshAt: now + 1 + 3_600_000 })
    await expect(readMusicChart(options, query)).rejects.toMatchObject({ code: 'CHART_REFRESH_FAILED' })
    expect(chart).toHaveBeenCalledOnce()
    expect(release).toHaveBeenCalledTimes(2)
    chart.mockResolvedValueOnce(PAGE)
    expect(await refreshMusicChartSnapshots(options, { now: () => now + 60_002 })).toMatchObject({ refreshed: 1 })
  })

  it('releases the lease and prevents another build in the same minute after a provider throws', async () => {
    const { options, repo, chart, release } = fixture(
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    const now = Date.now()
    await repo.enqueue(key, 'first', now)
    await repo.enqueue({ ...key, scope: '132' }, 'second', now + 1)
    expect(await refreshMusicChartSnapshots(options, { now: () => now + 1 })).toMatchObject({ failed: 1 })
    expect(release).toHaveBeenCalledTimes(2)
    expect(await refreshMusicChartSnapshots(options, { now: () => now + 59_999 })).toMatchObject({ acquired: false })
    expect(chart).toHaveBeenCalledOnce()
    chart.mockResolvedValueOnce(PAGE)
    expect(await refreshMusicChartSnapshots(options, { now: () => now + 60_001 })).toMatchObject({ refreshed: 1 })
  })

  it('returns the complete cold Spotify ranking when bounded artwork lookup is busy', async () => {
    const { options } = fixture()
    const songs = Array.from({ length: 50 }, (_, index) => entry('kworb', 'track', `spotify:track:${index}`))
    const covers = vi.fn(async () => {
      throw new MetadataBusyError(60)
    })
    const match = vi.fn(async () => [])
    const deps = { ...options, musicIds: { match }, spotifyCharts: { chart: async () => pageOf(songs), covers } }
    expect(await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 50 })).toMatchObject({ results: songs })
    expect(match).not.toHaveBeenCalled()
    const [[input]] = covers.mock.calls as unknown as [[{ songs: MusicChartItem[]; withAppleMusic: boolean }]]
    expect(input.songs).toHaveLength(8)
    expect(input.withAppleMusic).toBe(true)
  })

  it('caps Spotify enrichment at 50 reads while keeping all 50 ranked entries', async () => {
    const { options, repo } = fixture()
    const key = { chartId: 'songs-spotify', scope: 'jp' } as const
    const now = Date.now()
    await repo.save({
      ...key,
      id: 'spotify',
      refreshedAt: now - 1,
      lastReadAt: now - 1,
      now: now - 1,
      nextRefreshAt: now - 1,
      entries: [],
      totalResults: 0,
    })
    await repo.enqueue({ chartId: 'albums-top', scope: '0' }, 'album', now)
    const songs = Array.from({ length: 50 }, (_, index) => entry('kworb', 'track', `spotify:track:${index}`))
    let reads = 0
    const deps = {
      ...options,
      musicIds: {
        match: vi.fn(async (queries: unknown[]) => {
          reads += queries.length
          return queries.map(() => null)
        }),
      },
      spotifyCharts: {
        chart: vi.fn(async () => {
          reads += 1
          return pageOf(songs)
        }),
        covers: vi.fn(
          async ({ songs, withAppleMusic }: { songs: { item: MusicChartItem }[]; withAppleMusic: boolean }) => {
            reads += 2 * songs.length + Number(withAppleMusic)
            return songs.map(({ item }) => item)
          },
        ),
      },
    }
    expect(await refreshMusicChartSnapshots(deps, { now: () => now })).toMatchObject({ refreshed: 1 })
    expect(reads).toBe(50)
    expect(await readKeptChartSnapshot(deps, key)).toHaveLength(50)
    expect(await refreshMusicChartSnapshots(deps, { now: () => now + 59_999 })).toMatchObject({ acquired: false })
    expect(reads).toBe(50)
  })

  it('serves a kept Home snapshot without enrolling it in background refresh', async () => {
    const { options, repo, work } = fixture()
    const item = entry('deezer', 'album', 'deezer:album:1')
    expect(await readMusicChart(options, { ...query, snapshot: 'kept' })).toMatchObject({ results: [] })
    expect(await repo.get(key)).toBeNull()
    const now = Date.now() - 86_400_000
    await repo.save({ ...key, id: 'old', entries: [item], totalResults: 1, refreshedAt: now, nextRefreshAt: now, now })
    expect(await readMusicChart(options, { ...query, snapshot: 'kept' })).toMatchObject({ results: [item] })
    expect((await repo.get(key))?.lastReadAt).toBeNull()
    expect(work).toHaveLength(0)
  })

  it('reads and saves a page beyond the shared prefix at the requested offset', async () => {
    const item = entry('deezer', 'album', 'deezer:album:51')
    const { options, chart } = fixture(vi.fn(async () => ({ ...pageOf([item]), page: 2, totalResults: 51 })))
    const input = { ...query, page: 2, pageSize: 50 }
    expect(await readMusicChart(options, input)).toMatchObject({ results: [item] })
    expect(chart).toHaveBeenCalledWith(input)
    expect(await readMusicChart(options, input)).toMatchObject({ results: [item], page: 2, totalResults: 51 })
  })

  it('serves stale entries while deferring a refresh and preserves them on failure', async () => {
    const { options, repo, work, chart } = fixture(
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    const now = Date.now()
    const item = entry('deezer', 'album', 'deezer:album:1')
    await repo.save({
      ...key,
      id: 'old',
      entries: [item],
      totalResults: 1,
      refreshedAt: now - 86_400_000,
      nextRefreshAt: now,
      now: now - 86_400_000,
    })
    expect(await readMusicChart(options, query)).toMatchObject({ results: [item] })
    expect(chart).not.toHaveBeenCalled()
    await work[0]()
    expect(await readMusicChart(options, query)).toMatchObject({ results: [item] })
    expect(work).toHaveLength(1)
    expect(await repo.get(key)).toMatchObject({ consecutiveFailures: 1, lastReadAt: expect.any(Number) })
  })
})
