import type { MediaSchedule } from '@server/domain/calendar'
import { MetadataBusyError, UpstreamNotFoundError } from '@server/kernel/errors'
import { createMemoryUserSettings } from '@server/modules/identity'
import { createMemoryLeases, createMemorySiteSettings } from '@server/modules/platform'
import type { CalendarRange, MediaKind, MediaSearchItem } from '@shared/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listCalendarEntries } from './calendar'
import { calendarScheduleKey, warmCalendarSchedules, warmCalendarTitle } from './calendar-schedules'
import type { Deps } from './deps'
import type { CalendarScheduleRecord, MarkedWork, MediaFileRecord } from './ports'
import { memoryTitleSummaries } from './testing/title-summaries'

const december = { from: '2026-12-01', to: '2026-12-31' }

describe('calendar entries', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-01T12:00:00Z'))
  })

  afterEach(() => vi.restoreAllMocks())

  it('reads each film and series in the library once, with the active source and range', async () => {
    const { deps, calls } = depsWith(
      [
        record('tmdb:tv:1', 'tv', 1),
        record('tmdb:movie:2', 'movie', 2),
        record('isbn:book:9780140328721', 'book', null),
      ],
      {
        'tv:1': schedule({
          title: 'Show',
          episodes: [episode('2026-12-02', 1, 1), episode('2027-01-02', 1, 2)],
        }),
        'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
      },
    )

    const entries = await listCalendarEntries(deps, 'user-1', { ...december, language: 'en-US' })

    expect(entries.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical', 'tmdb:tv:1:s1e1'])
    expect(calls).toEqual([
      { userId: 'user-1' },
      { language: 'en-US', kind: 'tv', id: 1, range: { from: '2026-10-01', to: '2027-03-31' } },
      { language: 'en-US', kind: 'movie', id: 2, range: december },
    ])
  })

  it('needs no media source for a library without films or series', async () => {
    const { deps, calls } = depsWith([record('isbn:book:9780140328721', 'book', null)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).resolves.toEqual([])
    expect(calls).toEqual([{ userId: 'user-1' }])
  })

  it('reuses series schedules within a quarter and refreshes old dates outside the request', async () => {
    const provider = {
      'tv:1': schedule({ title: 'Show', episodes: [episode('2026-11-05', 1, 1), episode('2026-12-02', 1, 2)] }),
    }
    const { deps, calls, cache } = depsWith([record('tmdb:tv:1', 'tv', 1)], provider)
    await listCalendarEntries(deps, 'user-1', december)
    const november = { from: '2026-11-01', to: '2026-11-30' }
    expect(await listCalendarEntries(deps, 'user-1', november)).toMatchObject({ length: 1, 0: { date: '2026-11-05' } })
    expect(calls).toHaveLength(3)

    for (const entry of cache.values()) entry.updatedAt -= 7 * 60 * 60 * 1000
    provider['tv:1'] = schedule({ title: 'Show', episodes: [episode('2026-11-06', 1, 1)] })
    const pending: Array<() => Promise<void>> = []
    const stale = await listCalendarEntries(deps, 'user-1', november, (refresh) => pending.push(refresh))
    expect(stale).toMatchObject({ length: 1, 0: { date: '2026-11-05' } })
    expect(pending).toHaveLength(1)
    await pending[0]()
    expect(await listCalendarEntries(deps, 'user-1', november)).toMatchObject({ length: 1, 0: { date: '2026-11-06' } })
  })

  it('still reads the provider when the optional cache tables are unavailable', async () => {
    const { deps } = depsWith([record('tmdb:movie:2', 'movie', 2)], {
      'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
    })
    const unavailable = async () => {
      throw new Error('cache unavailable')
    }
    const entries = await listCalendarEntries(
      { ...deps, calendarSchedulesRepo: { list: unavailable, save: unavailable } },
      'user-1',
      december,
    )
    expect(entries).toMatchObject({ length: 1, 0: { date: '2026-12-02' } })
  })

  it('leaves out a title the provider cannot return and keeps the rest [spec: calendar/unavailable-title]', async () => {
    const { deps } = depsWith([record('tmdb:tv:404', 'tv', 404), record('tmdb:movie:2', 'movie', 2)], {
      'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
    })

    const entries = await listCalendarEntries(deps, 'user-1', december)

    expect(entries.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical'])
  })

  it('fails when the provider returns none of the titles', async () => {
    const { deps } = depsWith([record('tmdb:tv:404', 'tv', 404)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).rejects.toThrow('No schedule for tv:404')
  })

  it('adds followed series and marks what the library holds [spec: calendar/status]', async () => {
    const { deps } = depsWith(
      [record('tmdb:movie:2', 'movie', 2), { ...record('tmdb:movie:5', 'movie', 5), savedAt: null }],
      {
        'tv:1': schedule({ title: 'Show', episodes: [episode('2026-12-02', 1, 1), episode('2026-12-09', 1, 2)] }),
        'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'digital' }] }),
        'movie:5': schedule({ title: 'Unsaved', releases: [{ date: '2026-12-02', release: 'digital' }] }),
      },
      {
        following: ['tmdb:tv:1', 'isbn:book:1'],
        files: [
          { tmdbId: 1, seasonNumber: 1, episodeNumber: 1 },
          { tmdbId: 2, seasonNumber: null, episodeNumber: null },
        ],
      },
    )

    const entries = await listCalendarEntries(deps, 'user-1', december)

    expect(entries.map((entry) => [entry.id, entry.status])).toEqual([
      ['tmdb:movie:2:digital', 'available'],
      ['tmdb:tv:1:s1e1', 'available'],
      ['tmdb:tv:1:s1e2', 'following'],
    ])
  })

  it('gives episodes the time TVmaze says they air, and leaves the time out when it is unknown [spec: calendar/air-time-unknown]', async () => {
    const ids = { tvdb: 81189, imdb: 'tt0903747' }
    const { deps } = depsWith(
      [record('tmdb:tv:1', 'tv', 1), record('tmdb:tv:2', 'tv', 2), record('tmdb:tv:3', 'tv', 3)],
      {
        'tv:1': schedule({
          title: 'Known',
          externalIds: ids,
          episodes: [episode('2026-12-02', 1, 1), episode('2026-12-09', 1, 2)],
        }),
        'tv:2': schedule({
          title: 'Unknown',
          externalIds: { tvdb: null, imdb: 'tt0000002' },
          episodes: [episode('2026-12-03', 1, 1)],
        }),
        'tv:3': schedule({ title: 'No ids', episodes: [episode('2026-12-04', 1, 1)] }),
      },
    )
    const lookups: unknown[] = []
    const withTvmaze = {
      ...deps,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'tvmaze'],
      },
      airTimes: {
        airTimes: async (baseUrl: string, seriesIds: typeof ids) => {
          lookups.push({ baseUrl, seriesIds })
          return new Map(seriesIds.tvdb === 81189 ? [['s1e1', '2026-12-02T02:00:00.000Z']] : [])
        },
      },
    } as never as Deps

    const timed = await listCalendarEntries(withTvmaze, 'user-1', december)
    expect(timed.map((entry) => [entry.id, entry.type === 'episode' && entry.airTime])).toEqual([
      ['tmdb:tv:1:s1e1', '2026-12-02T02:00:00.000Z'],
      ['tmdb:tv:2:s1e1', null],
      ['tmdb:tv:3:s1e1', null],
      ['tmdb:tv:1:s1e2', null],
    ])
    expect(lookups).toEqual([
      { baseUrl: 'https://airmeta.test/v1/tvmaze', seriesIds: ids },
      { baseUrl: 'https://airmeta.test/v1/tvmaze', seriesIds: { tvdb: null, imdb: 'tt0000002' } },
    ])

    lookups.length = 0
    const unlisted = await listCalendarEntries(
      {
        ...withTvmaze,
        metadataCloud: { ...deps.metadataCloud, providers: async () => ['tmdb'] },
      } as never as Deps,
      'user-1',
      december,
    )
    expect(unlisted.map((entry) => entry.type === 'episode' && entry.airTime)).toEqual([null, null, null, null])
    expect(lookups).toEqual([])
  })

  it('reads air times for at most 15 series in one calendar', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => record(`tmdb:tv:${index + 1}`, 'tv', index + 1))
    const schedules = Object.fromEntries(
      rows.map((_, index) => [
        `tv:${index + 1}`,
        schedule({
          title: `Show ${index + 1}`,
          externalIds: { tvdb: index + 1, imdb: null },
          episodes: [episode('2026-12-02', 1, 1)],
        }),
      ]),
    )
    const { deps } = depsWith(rows, schedules)
    let lookups = 0
    await listCalendarEntries(
      {
        ...deps,
        metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tvmaze', providers: async () => ['tmdb', 'tvmaze'] },
        airTimes: {
          airTimes: async () => {
            lookups++
            return new Map()
          },
        },
      } as never as Deps,
      'user-1',
      december,
    )
    expect(lookups).toBe(15)
  })

  it('leaves out a film or series whose item has no TMDB id', async () => {
    const { deps } = depsWith([record('tmdb:tv:3', 'tv', null)], {})
    await expect(listCalendarEntries(deps, 'user-1', december)).resolves.toEqual([])
  })

  it('does not refresh a distant schedule or read TVmaze after only seven hours', async () => {
    const { deps, calls } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Later',
        episodes: [episode('2026-12-20', 1, 1)],
        externalIds: { tvdb: 1, imdb: null },
      }),
    })
    const airTimes = vi.fn(async () => new Map<string, string>())
    const withTvmaze = {
      ...deps,
      metadataCloud: { baseUrl: () => 'https://airmeta.test/v1/tvmaze', providers: async () => ['tmdb', 'tvmaze'] },
      airTimes: { airTimes },
    } as unknown as Deps
    const jobs: Array<() => Promise<void>> = []
    const start = Date.now()
    await listCalendarEntries(withTvmaze, 'user-1', december, (job) => jobs.push(job), start)
    await listCalendarEntries(withTvmaze, 'user-1', december, (job) => jobs.push(job), start + 7 * 3_600_000)
    for (const job of jobs) await job()
    expect(airTimes).not.toHaveBeenCalled()
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(1)

    jobs.length = 0
    await listCalendarEntries(withTvmaze, 'user-1', december, (job) => jobs.push(job), start + 24 * 3_600_000)
    expect(jobs).toHaveLength(1)
    await jobs[0]()
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(2)
    expect(airTimes).not.toHaveBeenCalled()

    jobs.length = 0
    await listCalendarEntries(withTvmaze, 'user-1', december, (job) => jobs.push(job), start + 13 * 86_400_000)
    await jobs[0]()
    expect(airTimes).toHaveBeenCalledTimes(1)
  })

  it('reuses cached TVmaze air times across calendar reads without calling TVmaze again [spec: calendar/air-time-cached]', async () => {
    const ids = { tvdb: 81189, imdb: 'tt0903747' }
    const { deps } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Known',
        externalIds: ids,
        episodes: [episode('2026-11-05', 1, 1), episode('2026-12-02', 1, 2)],
      }),
    })
    let airTimeCalls = 0
    const withTvmaze = {
      ...deps,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'tvmaze'],
      },
      airTimes: {
        airTimes: async () => {
          airTimeCalls += 1
          return new Map([
            ['s1e1', '2026-11-05T02:00:00.000Z'],
            ['s1e2', '2026-12-02T02:00:00.000Z'],
          ])
        },
      },
    } as never as Deps

    const decEntries = await listCalendarEntries(withTvmaze, 'user-1', december)
    expect(decEntries).toMatchObject([{ id: 'tmdb:tv:1:s1e2', airTime: '2026-12-02T02:00:00.000Z' }])
    const novEntries = await listCalendarEntries(withTvmaze, 'user-1', { from: '2026-11-01', to: '2026-11-30' })
    expect(novEntries).toMatchObject([{ id: 'tmdb:tv:1:s1e1', airTime: '2026-11-05T02:00:00.000Z' }])
    expect(airTimeCalls).toBe(1)
  })

  it('reads TMDB once across current and next quarter views', async () => {
    const { deps, calls } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Show',
        episodes: [episode('2026-12-30', 1, 1), episode('2027-01-02', 1, 2)],
      }),
    })

    await listCalendarEntries(deps, 'user-1', december)
    await listCalendarEntries(deps, 'user-1', { from: '2027-01-01', to: '2027-01-31' })
    const providerCallsBefore = calls.filter((call) => 'kind' in (call as object)).length
    expect(providerCallsBefore).toBe(1)

    const crossQuarterWeek = await listCalendarEntries(deps, 'user-1', { from: '2026-12-28', to: '2027-01-03' })
    expect(crossQuarterWeek.map((entry) => entry.id)).toEqual(['tmdb:tv:1:s1e1', 'tmdb:tv:1:s1e2'])
    expect(calls.filter((call) => 'kind' in (call as object)).length).toBe(1)
  })

  it('backfills air times once for legacy cached schedules and warms a single title', async () => {
    const { deps, cache } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Legacy',
        externalIds: { tvdb: 81189, imdb: null },
        episodes: [episode('2026-12-02', 1, 1)],
      }),
    })
    const key = calendarScheduleKey('https://airmeta.test/v1/tmdb', 'tmdb:tv:1', {
      from: '2026-10-01',
      to: '2026-12-31',
    })
    cache.set(key, {
      key,
      schedule: schedule({
        title: 'Legacy',
        externalIds: { tvdb: 81189, imdb: null },
        episodes: [episode('2026-12-02', 1, 1)],
      }),
      updatedAt: Date.now(),
      retryAt: 0,
      failureCount: 0,
    })
    let airTimeCalls = 0
    const withTvmaze = {
      ...deps,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'tvmaze'],
      },
      airTimes: {
        airTimes: async () => {
          airTimeCalls += 1
          return new Map([['s1e1', '2026-12-02T02:00:00.000Z']])
        },
      },
    } as never as Deps

    const pending: Array<() => Promise<void>> = []
    expect(await listCalendarEntries(withTvmaze, 'user-1', december, (work) => pending.push(work))).toMatchObject([
      { id: 'tmdb:tv:1:s1e1', airTime: null },
    ])
    expect(pending).toHaveLength(1)
    await pending[0]()
    expect(await listCalendarEntries(withTvmaze, 'user-1', december, (work) => pending.push(work))).toMatchObject([
      { id: 'tmdb:tv:1:s1e1', airTime: '2026-12-02T02:00:00.000Z' },
    ])
    expect(airTimeCalls).toBe(1)

    cache.clear()
    let batched = 0
    const withBatch = {
      ...withTvmaze,
      // AirMeta is not cooling down.
      siteSettings: createMemorySiteSettings(),
      mediaProvider: {
        ...deps.mediaProvider,
        schedules: async () => {
          batched += 1
          return [
            {
              status: 'fulfilled' as const,
              value: schedule({
                title: 'Warmed',
                releases: [{ date: '2026-12-10', release: 'theatrical' }],
              }),
            },
          ]
        },
      },
    } as never as Deps
    await warmCalendarTitle(withBatch, 'user-1', { mediaKey: 'tmdb:movie:2', kind: 'movie', tmdbId: 2 })
    expect(batched).toBe(1)
    expect(cache.size).toBe(1)
    // Calling warmCalendarTitle again for a fresh cached title does not re-read AirMeta.
    await warmCalendarTitle(withBatch, 'user-1', { mediaKey: 'tmdb:movie:2', kind: 'movie', tmdbId: 2 })
    expect(batched).toBe(1)
  })

  it('leaves AirMeta alone while it is busy, and shows schedules without air times then [spec: admin/background-yields-when-busy]', async () => {
    const siteSettings = createMemorySiteSettings()
    const { deps } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Busy',
        externalIds: { tvdb: 81189, imdb: null },
        episodes: [episode('2026-12-02', 1, 1)],
      }),
    })
    const airTimes = vi.fn(async () => {
      throw new MetadataBusyError(60)
    })
    const busy = {
      ...deps,
      siteSettings,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'tvmaze'],
      },
      airTimes: { airTimes },
    } as never as Deps

    const entries = await listCalendarEntries(busy, 'user-1', december)
    expect(entries).toMatchObject([{ id: 'tmdb:tv:1:s1e1' }])
    expect(entries[0]).not.toHaveProperty('airTime', expect.any(String))
    expect(airTimes).toHaveBeenCalledOnce()
    expect(await siteSettings.get('metadata_busy_until')).toBeGreaterThan(Date.now())

    // A title saved now is warmed by a later pass, not while AirMeta cools down.
    const schedules = vi.fn()
    await warmCalendarTitle(
      {
        ...busy,
        mediaProvider: { ...deps.mediaProvider, schedules },
      } as never as Deps,
      'user-1',
      {
        mediaKey: 'tmdb:movie:2',
        kind: 'movie',
        tmdbId: 2,
      },
    )
    expect(schedules).not.toHaveBeenCalled()

    // A warm that AirMeta refuses holds the cooldown rather than reporting a cache failure.
    await siteSettings.delete(['metadata_busy_until'], Date.now())
    const refused = vi.fn(async () => {
      throw new MetadataBusyError(90)
    })
    await warmCalendarTitle(
      {
        ...busy,
        mediaProvider: { ...deps.mediaProvider, schedules: refused },
      } as never as Deps,
      'user-1',
      { mediaKey: 'tmdb:movie:2', kind: 'movie', tmdbId: 2 },
    )
    expect(refused).toHaveBeenCalledOnce()
    expect(await siteSettings.get('metadata_busy_until')).toBeGreaterThan(Date.now() + 80_000)
  })

  it('serves cached titles immediately and defers missing titles and legacy air-time fills when defer is provided', async () => {
    const { deps, cache, calls } = depsWith(
      [record('tmdb:movie:1', 'movie', 1), record('tmdb:movie:2', 'movie', 2), record('tmdb:tv:3', 'tv', 3)],
      {
        'movie:1': schedule({ title: 'Cached Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
        'movie:2': schedule({ title: 'Missing Film', releases: [{ date: '2026-12-10', release: 'theatrical' }] }),
      },
    )
    const key1 = calendarScheduleKey('https://airmeta.test/v1/tmdb', 'tmdb:movie:1', null)
    cache.set(key1, {
      key: key1,
      schedule: schedule({ title: 'Cached Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
      updatedAt: Date.now(),
      retryAt: 0,
      failureCount: 0,
    })
    const key3 = calendarScheduleKey('https://airmeta.test/v1/tmdb', 'tmdb:tv:3', {
      from: '2026-10-01',
      to: '2026-12-31',
    })
    cache.set(key3, {
      key: key3,
      schedule: schedule({
        title: 'Legacy Series',
        externalIds: { tvdb: 81189, imdb: null },
        episodes: [episode('2026-12-05', 1, 1)],
      }),
      updatedAt: Date.now(),
      retryAt: 0,
      failureCount: 0,
    })
    let airTimeCalls = 0
    const withTvmaze = {
      ...deps,
      metadataCloud: {
        baseUrl: (provider: string) => `https://airmeta.test/v1/${provider}`,
        providers: async () => ['tmdb', 'tvmaze'],
      },
      airTimes: {
        airTimes: async () => {
          airTimeCalls += 1
          return new Map([['s1e1', '2026-12-05T02:00:00.000Z']])
        },
      },
    } as never as Deps

    const deferred: Array<() => Promise<void>> = []
    const first = await listCalendarEntries(withTvmaze, 'user-1', december, (work) => deferred.push(work))
    expect(first.map((entry) => entry.id)).toEqual(['tmdb:movie:1:theatrical', 'tmdb:tv:3:s1e1'])
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(0)
    expect(airTimeCalls).toBe(0)
    expect(deferred).toHaveLength(1)

    await deferred[0]()
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(1)
    expect(airTimeCalls).toBe(1)
    const second = await listCalendarEntries(withTvmaze, 'user-1', december, (work) => deferred.push(work))
    expect(second.map((entry) => [entry.id, entry.type === 'episode' ? entry.airTime : null])).toEqual([
      ['tmdb:movie:1:theatrical', null],
      ['tmdb:tv:3:s1e1', '2026-12-05T02:00:00.000Z'],
      ['tmdb:movie:2:theatrical', null],
    ])
  })

  it('backs off failed titles so they are not re-read before their retry time while others render [spec: calendar/failed-title-backoff]', async () => {
    const t0 = Date.parse('2026-12-04T12:00:00.000Z')
    const { deps, calls, cache } = depsWith(
      [record('tmdb:movie:404', 'movie', 404), record('tmdb:movie:2', 'movie', 2)],
      {
        'movie:2': schedule({ title: 'Film', releases: [{ date: '2026-12-02', release: 'theatrical' }] }),
      },
    )
    const deferred: Array<() => Promise<void>> = []
    const providerReads = () => calls.filter((call) => 'kind' in (call as object))

    // First use: movie:404 fails (recorded with 1h backoff), movie:2 renders normally.
    const first = await listCalendarEntries(deps, 'user-1', december, (work) => deferred.push(work), t0)
    expect(first.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical'])
    expect(providerReads()).toHaveLength(2)
    const failedKey = calendarScheduleKey('https://cloud.airkino.test/tmdb/3', 'tmdb:movie:404', null)
    expect(cache.get(failedKey)).toMatchObject({
      schedule: null,
      failureCount: 1,
      retryAt: t0 + 60 * 60 * 1000,
    })

    // Re-opening 30 minutes later (before retryAt): zero provider reads, no refresh scheduled, movie:2 still renders.
    const second = await listCalendarEntries(
      deps,
      'user-1',
      december,
      (work) => deferred.push(work),
      t0 + 30 * 60 * 1000,
    )
    expect(second.map((entry) => entry.id)).toEqual(['tmdb:movie:2:theatrical'])
    expect(providerReads()).toHaveLength(2)
    expect(deferred).toHaveLength(0)

    // After 1 hour (at retryAt): deferred refresh retries movie:404 once and doubles backoff to 2 hours.
    await listCalendarEntries(deps, 'user-1', december, (work) => deferred.push(work), t0 + 60 * 60 * 1000)
    expect(providerReads()).toHaveLength(2)
    expect(deferred).toHaveLength(1)
    await deferred[0]()
    expect(providerReads()).toHaveLength(3)
    expect(cache.get(failedKey)).toMatchObject({
      schedule: null,
      failureCount: 2,
      retryAt: t0 + 3 * 60 * 60 * 1000,
    })

    // 404 (UpstreamNotFoundError) backs off immediately for 1 day.
    const notFoundDeps = {
      ...deps,
      mediaProvider: {
        ...deps.mediaProvider,
        schedule: async () => {
          throw new UpstreamNotFoundError('TMDB request failed: 404')
        },
      },
    } as never as Deps
    await listCalendarEntries(notFoundDeps, 'user-1', december, (work) => deferred.push(work), t0 + 3 * 60 * 60 * 1000)
    await deferred[1]()
    expect(cache.get(failedKey)).toMatchObject({
      schedule: null,
      failureCount: 3,
      retryAt: t0 + 27 * 60 * 60 * 1000,
    })
  })

  it('reuses a schedule across languages and displays localized titles from title summaries [spec: calendar/language-shared]', async () => {
    const t0 = Date.parse('2026-12-04T12:00:00.000Z')
    const { deps, calls, titleSummariesRepo } = depsWith(
      [record('tmdb:movie:2', 'movie', 2), record('tmdb:tv:1', 'tv', 1)],
      {
        'movie:2': schedule({
          title: 'Dune: Part Three',
          posterUrl: 'https://image.tmdb.org/t/p/w154/dune-en.jpg',
          releases: [{ date: '2026-12-11', release: 'theatrical' }],
        }),
        'tv:1': schedule({
          title: 'Severance',
          posterUrl: 'https://image.tmdb.org/t/p/w154/sev-en.jpg',
          episodes: [episode('2026-12-08', 2, 4)],
        }),
      },
    )
    await titleSummariesRepo.save([
      summaryRecord('tmdb:movie:2', 'en-US', 'Dune: Part Three', 'https://image.tmdb.org/t/p/w342/dune-en.jpg'),
      summaryRecord('tmdb:movie:2', 'zh-CN', '沙丘3', 'https://image.tmdb.org/t/p/w342/dune-zh.jpg'),
      summaryRecord('tmdb:tv:1', 'en-US', 'Severance', 'https://image.tmdb.org/t/p/w342/sev-en.jpg'),
      summaryRecord('tmdb:tv:1', 'zh-CN', '人生切割术', 'https://image.tmdb.org/t/p/w342/sev-zh.jpg'),
    ])

    const providerReads = () => calls.filter((call) => 'kind' in (call as object))
    const english = await listCalendarEntries(deps, 'user-1', { ...december, language: 'en-US' }, undefined, t0)
    expect(english.map((entry) => [entry.mediaKey, entry.title, entry.posterUrl])).toEqual([
      ['tmdb:tv:1', 'Severance', 'https://image.tmdb.org/t/p/w342/sev-en.jpg'],
      ['tmdb:movie:2', 'Dune: Part Three', 'https://image.tmdb.org/t/p/w342/dune-en.jpg'],
    ])
    expect(providerReads()).toHaveLength(2)

    const chinese = await listCalendarEntries(deps, 'user-1', { ...december, language: 'zh-CN' }, undefined, t0)
    expect(chinese.map((entry) => [entry.mediaKey, entry.title, entry.posterUrl])).toEqual([
      ['tmdb:tv:1', '人生切割术', 'https://image.tmdb.org/t/p/w342/sev-zh.jpg'],
      ['tmdb:movie:2', '沙丘3', 'https://image.tmdb.org/t/p/w342/dune-zh.jpg'],
    ])
    expect(providerReads()).toHaveLength(2)
  })

  it('keeps the cached calendar visible when localized summaries cannot be read', async () => {
    const { deps } = depsWith([record('tmdb:movie:1', 'movie', 1)], {
      'movie:1': schedule({ title: 'Cached title', releases: [{ release: 'theatrical', date: '2026-12-02' }] }),
    })
    const providerFailure = new Error('Summary store unavailable')
    const entries = await listCalendarEntries(
      {
        ...deps,
        titleSummariesRepo: {
          ...deps.titleSummariesRepo,
          list: async () => {
            throw providerFailure
          },
        },
      },
      'user-1',
      december,
    )
    expect(entries).toMatchObject([{ title: 'Cached title' }])
  })

  it('never refreshes ended series periods and skips refreshers while the AC1 cooldown holds', async () => {
    const now = Date.parse('2026-12-04T12:00:00.000Z')
    const { deps, calls, cache, settings } = depsWith([record('tmdb:tv:1', 'tv', 1)], {
      'tv:1': schedule({
        title: 'Show',
        episodes: [episode('2026-08-15', 1, 1), episode('2026-12-05', 2, 1)],
      }),
    })
    const q3 = { from: '2026-07-01', to: '2026-09-30' }
    const q4 = { from: '2026-10-01', to: '2026-12-31' }
    const q3Key = calendarScheduleKey('https://cloud.airkino.test/tmdb/3', 'tmdb:tv:1', q3)
    const q4Key = calendarScheduleKey('https://cloud.airkino.test/tmdb/3', 'tmdb:tv:1', q4)
    // Ended quarter read 60 days ago: must never be re-read.
    cache.set(q3Key, {
      key: q3Key,
      schedule: schedule({ title: 'Show', episodes: [episode('2026-08-15', 1, 1)] }),
      updatedAt: now - 60 * 24 * 60 * 60 * 1000,
      retryAt: 0,
      failureCount: 0,
    })
    // Current quarter read 7 hours ago: stale, eligible when not cooling down.
    cache.set(q4Key, {
      key: q4Key,
      schedule: schedule({ title: 'Show', episodes: [episode('2026-12-05', 2, 1)] }),
      updatedAt: now - 7 * 60 * 60 * 1000,
      retryAt: 0,
      failureCount: 0,
    })

    const deferred: Array<() => Promise<void>> = []
    const august = await listCalendarEntries(
      deps,
      'user-1',
      { from: '2026-08-01', to: '2026-08-31' },
      (work) => deferred.push(work),
      now,
    )
    expect(august).toMatchObject([{ id: 'tmdb:tv:1:s1e1', date: '2026-08-15' }])
    expect(deferred).toHaveLength(0)
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(0)

    // While AC1 cooldown holds, neither the view refresher nor warmCalendarSchedules calls AirMeta.
    await settings.set('metadata_busy_until', now + 60_000, now)
    const decWhileBusy = await listCalendarEntries(deps, 'user-1', december, (work) => deferred.push(work), now)
    expect(decWhileBusy).toMatchObject([{ id: 'tmdb:tv:1:s2e1', date: '2026-12-05' }])
    expect(deferred).toHaveLength(0)

    const warmDeps = {
      ...deps,
      memberStateRepo: {
        ...deps.memberStateRepo,
        listMarkedTitles: async () => [{ kind: 'tv', tmdbId: 1 }],
      },
    } as never as Deps
    await expect(warmCalendarSchedules(warmDeps, new Date(now))).resolves.toEqual({ warmed: 0, failed: 0 })
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(0)

    // Once cooldown expires, the stale current quarter schedules one refresh.
    await listCalendarEntries(deps, 'user-1', december, (work) => deferred.push(work), now + 61_000)
    expect(deferred).toHaveLength(1)
    await deferred[0]()
    expect(calls.filter((call) => 'kind' in (call as object))).toHaveLength(1)
  })
})

function summaryRecord(mediaKey: string, language: string, title: string, posterUrl: string) {
  const kind = mediaKey.startsWith('tmdb:tv:') ? 'tv' : 'movie'
  const id = Number(mediaKey.split(':')[2])
  const summary: MediaSearchItem = {
    id,
    kind,
    title,
    originalTitle: title,
    overview: '',
    posterUrl,
    backdropUrl: null,
    releaseYear: '2026',
    rating: null,
    genres: [],
  }
  return { mediaKey, language, isArtworkLocalized: true, summary, readAt: Date.now(), retryAt: 0 }
}

/** A work the member marked, as the calendar reads it. */
interface MarkedRow {
  mediaKey: string
  kind: 'movie' | 'tv' | 'music' | 'book'
  tmdbId: number | null
  savedAt: string | null
  watchedAt: string | null
}

function record(mediaKey: string, kind: MarkedRow['kind'], tmdbId: number | null): MarkedRow {
  return { mediaKey, kind, tmdbId, savedAt: '2026-11-01T00:00:00.000Z', watchedAt: null }
}

const TYPE_OF_KIND = { movie: 'Movie', tv: 'Series', music: 'MusicAlbum', book: 'Book' } as const

/** The member state the calendar reads: films and series the member marked saved or watched. */
function markedWorks(userId: string, rows: MarkedRow[], calls: unknown[]) {
  const works = rows.flatMap((row): MarkedWork[] => {
    const favoritedAt = row.savedAt ? Date.parse(row.savedAt) : null
    const playedAt = row.watchedAt ? Date.parse(row.watchedAt) : null
    if (favoritedAt === null && playedAt === null) return []
    return [
      {
        itemId: `item-${row.mediaKey}`,
        type: TYPE_OF_KIND[row.kind],
        mediaKey: row.mediaKey,
        title: row.mediaKey,
        year: null,
        posterPath: null,
        tmdbId: row.tmdbId,
        creators: [],
        held: false,
        favoritedAt,
        playedAt,
        updatedAt: favoritedAt ?? playedAt ?? 0,
      },
    ]
  })
  return {
    listMarked: async (memberId: string, filter: { types: readonly string[] }) => {
      calls.push({ userId: memberId })
      const rowsOf = memberId === userId ? works.filter((work) => filter.types.includes(work.type)) : []
      return { rows: rowsOf, total: rowsOf.length }
    },
    listMarkedTitles: async () =>
      works.flatMap((work) =>
        work.tmdbId !== null && (work.type === 'Movie' || work.type === 'Series')
          ? [{ kind: work.type === 'Movie' ? ('movie' as const) : ('tv' as const), tmdbId: work.tmdbId }]
          : [],
      ),
  }
}

function schedule(input: Partial<MediaSchedule> & { title: string }): MediaSchedule {
  return { posterUrl: null, animation: false, releases: [], episodes: [], externalIds: null, ...input }
}

function episode(date: string, seasonNumber: number, episodeNumber: number) {
  return { date, seasonNumber, episodeNumber, episodeTitle: null, seasonFinale: false }
}

function depsWith(
  rows: MarkedRow[],
  schedules: Record<string, MediaSchedule>,
  extra: { following?: string[]; files?: Array<Partial<MediaFileRecord>> } = {},
) {
  const calls: unknown[] = []
  const cache = new Map<string, CalendarScheduleRecord>()
  const settings = createMemorySiteSettings()
  const titleSummariesRepo = memoryTitleSummaries()
  const deps = {
    userSettings: createMemoryUserSettings(),
    calendarSchedulesRepo: {
      list: async (keys: string[]) => [...cache.values()].filter((record) => keys.includes(record.key)),
      save: async (records: CalendarScheduleRecord[]) => {
        for (const entry of records) {
          const prev = cache.get(entry.key)
          cache.set(entry.key, {
            ...entry,
            schedule: entry.schedule ?? prev?.schedule ?? null,
            updatedAt: entry.schedule ? entry.updatedAt : (prev?.updatedAt ?? entry.updatedAt),
          })
        }
      },
    },
    titleSummariesRepo,
    siteSettings: settings,
    leases: createMemoryLeases(),
    memberStateRepo: markedWorks('user-1', rows, calls),
    subscriptionsRepo: {
      listForUser: async (userId: string, subject: string) => {
        expect([userId, subject]).toEqual(['user-1', 'series'])
        return (extra.following ?? []).map((subjectKey) => ({ subjectKey, endedAt: null }))
      },
      listLive: async (subject: string) => {
        expect(subject).toBe('series')
        return (extra.following ?? []).map((subjectKey) => ({ subjectKey, endedAt: null }))
      },
    },
    mediaFilesRepo: {
      listByTitles: async (mediaType: 'movie' | 'series', tmdbIds: readonly number[]) =>
        (extra.files ?? []).filter(
          (file) => tmdbIds.includes(file.tmdbId as number) && (file.seasonNumber == null) === (mediaType === 'movie'),
        ),
    },
    mediaSourcesRepo: { findEnabled: async () => null },
    metadataCloud: { baseUrl: () => 'https://cloud.airkino.test/tmdb/3', providers: async () => ['tmdb'] },
    mediaProvider: {
      schedule: async (source: { language: string }, kind: MediaKind, id: number, range: CalendarRange) => {
        calls.push({ language: source.language, kind, id, range })
        const value = schedules[`${kind}:${id}`]
        if (!value) throw new Error(`No schedule for ${kind}:${id}`)
        return value
      },
    },
  }
  return { deps: deps as never as Deps, calls, cache, settings, titleSummariesRepo }
}
