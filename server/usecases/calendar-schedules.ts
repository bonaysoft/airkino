import { episodeKey, type MediaSchedule } from '@server/domain/calendar'
import { parseTmdbMediaKey } from '@shared/media-key'
import type { CalendarRange, MediaKind } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import type { CalendarScheduleRecord, SourceTarget } from './ports'
import { MetadataBusyError, UpstreamNotFoundError } from './resource-errors'

const DAY_MS = 24 * 60 * 60 * 1000
const NEAR_AIR_DATE_FRESH_MS = DAY_MS / 4
const BASE_BACKOFF_MS = 60 * 60 * 1000
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000
// Bounded synchronous batch used only on first use when D1 holds no schedule for the period.
const FIRST_USE_LIMIT = 50
const CUSTOM_FIRST_USE_LIMIT = 150
// Refresh or backfill a bounded number of titles within the Worker's post-response window
// (one AirMeta batch of 50, avoiding burst rate limits).
const REFRESH_LIMIT = 50
// Warm a bounded number of titles per scheduled metadata refresh pass.
const WARM_LIMIT = 100
// One instance-wide calendar refresher runs at a time, held in `dispatch_lanes`.
const CALENDAR_REFRESH_LANE = 'calendar:refresh'
const REFRESH_LEASE_MS = 2 * 60 * 1000
// At most this many series look up TVmaze air times in one fetch batch.
const MAX_AIR_TIME_SERIES = 15
const MAX_FOLLOWED_REQUESTS = 500

export interface ScheduleTitle {
  mediaKey: string
  kind: MediaKind
  tmdbId: number
}

interface ScheduleRead extends ScheduleTitle {
  key: string
  period: CalendarRange | null
  fetchRange?: CalendarRange
  requiredThrough?: string
}

type StoredScheduleRecord = CalendarScheduleRecord & { schedule: MediaSchedule }

export type DeferCalendarRefresh = (refresh: () => Promise<void>) => void

/** Language-independent key for a schedule row in `calendar_schedule_snapshots`. */
export function calendarScheduleKey(baseUrl: string, mediaKey: string, period: CalendarRange | null): string {
  return JSON.stringify([baseUrl, mediaKey, period])
}

export async function readCalendarSchedules(
  deps: Deps,
  source: SourceTarget,
  titles: ScheduleTitle[],
  range: CalendarRange,
  defer?: DeferCalendarRefresh,
  now = Date.now(),
): Promise<Map<string, MediaSchedule>> {
  const periods = seriesPeriods(range)
  const today = isoDate(now)
  const requests = buildScheduleReads(source, titles, periods, today)
  const cached = await listCachedSchedules(deps, requests)
  const byKey = new Map(cached.map((record) => [record.key, record]))
  const hasAnyRecord = byKey.size > 0

  const missing = requests.filter(({ key }) => !byKey.has(key))
  const dueRetry = requests.filter(({ key, period }) => {
    const record = byKey.get(key)
    return Boolean(record && record.schedule === null && record.retryAt <= now && !isEndedPeriod(period, today))
  })
  const stale = requests
    .filter((read) => {
      const record = byKey.get(read.key)
      return Boolean(
        record?.schedule && record.retryAt <= now && !isEndedPeriod(read.period, today) && isStale(record, read, now),
      )
    })
    .sort((a, b) => (byKey.get(a.key)?.updatedAt ?? now) - (byKey.get(b.key)?.updatedAt ?? now))

  const firstUseLimit = source.auth?.apiKey ? CUSTOM_FIRST_USE_LIMIT : FIRST_USE_LIMIT
  const syncBatch = hasAnyRecord ? [] : missing.slice(0, firstUseLimit)
  const syncKeys = new Set(syncBatch.map(({ key }) => key))
  if (syncBatch.length > 0 && (await metadataCooldownUntil(deps, now)) === null) {
    const owner = await acquireCalendarRefreshLease(deps, now)
    if (owner) {
      try {
        const latest = await listCachedSchedules(deps, requests)
        for (const record of latest) byKey.set(record.key, record)
        if (latest.length === 0) {
          const { records, failures } = await fetchAndSaveSchedules(deps, source, syncBatch, range, now, byKey)
          for (const record of records) byKey.set(record.key, record)
          if (!records.some((record) => record.schedule) && failures.length > 0) throw failures[0].reason
        }
      } finally {
        await releaseCalendarRefreshLease(deps, owner, now)
      }
    }
  }

  const needsAirTimes: StoredScheduleRecord[] = requests
    .flatMap(({ key, kind, period }) => {
      if (kind !== 'tv' || syncKeys.has(key) || isEndedPeriod(period, today)) return []
      const record = byKey.get(key)
      if (!record?.schedule || record.retryAt > now || record.schedule.airTimes !== undefined) return []
      if (!hasUpcomingAirTimes(record.schedule, now)) return []
      return [record as StoredScheduleRecord]
    })
    .slice(0, MAX_AIR_TIME_SERIES)

  const backgroundReads = (hasAnyRecord ? [...missing, ...dueRetry, ...stale] : missing.slice(firstUseLimit)).slice(
    0,
    REFRESH_LIMIT,
  )

  if (defer && (backgroundReads.length > 0 || needsAirTimes.length > 0)) {
    await scheduleLeasedRefresh(deps, defer, now, async () => {
      if ((await metadataCooldownUntil(deps, now)) !== null) return
      const latest = await listCachedSchedules(deps, backgroundReads)
      const current = new Map(latest.map((record) => [record.key, record]))
      const due = backgroundReads.filter((read) => {
        const record = current.get(read.key)
        return !record || (!isEndedPeriod(read.period, today) && record.retryAt <= now && isStale(record, read, now))
      })
      await fetchAndSaveSchedules(deps, source, due, range, now, current)
      if (needsAirTimes.length > 0 && (await metadataCooldownUntil(deps, now)) === null) {
        const latest = await deps.calendarSchedulesRepo.list(needsAirTimes.map(({ key }) => key))
        const eligible = latest.filter((record): record is StoredScheduleRecord =>
          Boolean(record.schedule && record.retryAt <= now && record.schedule.airTimes === undefined),
        )
        const filled = await attachAirTimes(deps, eligible, MAX_AIR_TIME_SERIES, now)
        if (filled.changed.length > 0) {
          await deps.calendarSchedulesRepo
            .save(filled.changed)
            .catch((error: unknown) => logCacheFailure('write', error))
        }
      }
    })
  }

  return mergeSchedulesByTitle(titles, requests, byKey)
}

/**
 * Pre-warms and refreshes `calendar_schedule_snapshots` for every saved, watched, or followed film and
 * series across the instance (current and next quarter), called during `refreshLibraryMetadata`.
 */
export async function warmCalendarSchedules(
  deps: Deps,
  nowDate = new Date(),
): Promise<{ warmed: number; failed: number }> {
  if (!deps.calendarSchedulesRepo || !deps.libraryRepo?.listAllActiveCalendarTitles) {
    return { warmed: 0, failed: 0 }
  }
  const [libraryTitles, following] = await Promise.all([
    deps.libraryRepo.listAllActiveCalendarTitles(),
    deps.requestsRepo?.list({ group: 'following', page: 1, pageSize: MAX_FOLLOWED_REQUESTS }) ??
      Promise.resolve({ items: [], total: 0 }),
  ])
  const byMediaKey = new Map<string, ScheduleTitle>()
  for (const title of libraryTitles) byMediaKey.set(title.mediaKey, title)
  for (const request of following.items) {
    const parsed = parseTmdbMediaKey(request.mediaKey)
    if (parsed?.kind === 'tv' && !byMediaKey.has(request.mediaKey)) {
      byMediaKey.set(request.mediaKey, { mediaKey: request.mediaKey, kind: 'tv', tmdbId: parsed.tmdbId })
    }
  }
  const titles = [...byMediaKey.values()]
  if (titles.length === 0) return { warmed: 0, failed: 0 }

  const now = nowDate.getTime()
  if ((await metadataCooldownUntil(deps, now)) !== null) return { warmed: 0, failed: 0 }

  let source: SourceTarget
  try {
    source = await resolveSourceTarget(deps, 'tmdb')
  } catch {
    return { warmed: 0, failed: 0 }
  }

  const owner = await acquireCalendarRefreshLease(deps, now)
  if (!owner) return { warmed: 0, failed: 0 }

  try {
    const today = isoDate(now)
    const current = quarterContaining(today)
    const next = nextQuarter(current)
    const requests = buildScheduleReads(source, titles, [current, next], today)
    const cached = await listCachedSchedules(deps, requests)
    const byKey = new Map(cached.map((record) => [record.key, record]))
    const missing = requests.filter(({ key }) => !byKey.has(key))
    const dueRetry = requests.filter(({ key, period }) => {
      const record = byKey.get(key)
      return Boolean(record && record.schedule === null && record.retryAt <= now && !isEndedPeriod(period, today))
    })
    const stale = requests
      .filter((read) => {
        const record = byKey.get(read.key)
        return Boolean(
          record?.schedule && record.retryAt <= now && !isEndedPeriod(read.period, today) && isStale(record, read, now),
        )
      })
      .sort((a, b) => (byKey.get(a.key)?.updatedAt ?? now) - (byKey.get(b.key)?.updatedAt ?? now))

    const due = [...missing, ...dueRetry, ...stale].slice(0, WARM_LIMIT)
    let warmed = 0
    let failed = 0
    for (let start = 0; start < due.length; start += REFRESH_LIMIT) {
      if ((await metadataCooldownUntil(deps, now)) !== null) break
      const chunk = due.slice(start, start + REFRESH_LIMIT)
      const result = await fetchAndSaveSchedules(deps, source, chunk, current, now, byKey)
      warmed += chunk.length - result.failures.length
      failed += result.failures.length
    }
    return { warmed, failed }
  } finally {
    await releaseCalendarRefreshLease(deps, owner, now)
  }
}

/** Pre-warms a single title's schedule for the current quarter after a save or follow action. */
export async function warmCalendarTitle(
  deps: Deps,
  userId: string,
  title: ScheduleTitle,
  now = Date.now(),
): Promise<void> {
  if (!deps.calendarSchedulesRepo) return
  let owner: string | null = null
  try {
    // Background work: it leaves AirMeta alone while it is cooling down.
    if ((await metadataCooldownUntil(deps, now)) !== null) return
    const source = await resolveSourceTarget(deps, 'tmdb', { userId })
    owner = await acquireCalendarRefreshLease(deps, now)
    if (!owner) return
    const current = quarterContaining(isoDate(now))
    const reads = buildScheduleReads(source, [title], [current], isoDate(now))
    const cached = await listCachedSchedules(deps, reads)
    const byKey = new Map(cached.map((record) => [record.key, record]))
    const due = reads.filter((read) => {
      const record = byKey.get(read.key)
      if (!record) return true
      if (record.retryAt > now) return false
      return !record.schedule || isStale(record, read, now)
    })
    if (due.length === 0) return
    await fetchAndSaveSchedules(deps, source, due, current, now, byKey)
  } catch (error) {
    if (await noteMetadataBusy(deps, error, now)) return
    logCacheFailure('write', error)
  } finally {
    if (owner) await releaseCalendarRefreshLease(deps, owner, now)
  }
}

async function listCachedSchedules(deps: Deps, reads: ScheduleRead[]): Promise<CalendarScheduleRecord[]> {
  return deps.calendarSchedulesRepo.list(reads.map(({ key }) => key)).catch((error: unknown) => {
    logCacheFailure('read', error)
    return []
  })
}

async function scheduleLeasedRefresh(
  deps: Deps,
  defer: DeferCalendarRefresh,
  now: number,
  work: () => Promise<void>,
): Promise<void> {
  if ((await metadataCooldownUntil(deps, now)) !== null) return
  const owner = await acquireCalendarRefreshLease(deps, now)
  if (!owner) return
  try {
    defer(async () => {
      try {
        await work()
      } finally {
        await releaseCalendarRefreshLease(deps, owner, now)
      }
    })
  } catch (error) {
    await releaseCalendarRefreshLease(deps, owner, now)
    throw error
  }
}

async function acquireCalendarRefreshLease(deps: Deps, now: number): Promise<string | null> {
  const owner = crypto.randomUUID()
  const acquiredAt = new Date(now).toISOString()
  const leaseExpiresAt = new Date(now + REFRESH_LEASE_MS).toISOString()
  try {
    const { acquired } = await deps.dispatchLanesRepo.acquire(CALENDAR_REFRESH_LANE, owner, acquiredAt, leaseExpiresAt)
    return acquired ? owner : null
  } catch (error) {
    logCacheFailure('write', error)
    return null
  }
}

async function releaseCalendarRefreshLease(deps: Deps, owner: string, now: number): Promise<void> {
  const releasedAt = new Date(now).toISOString()
  await deps.dispatchLanesRepo
    .release(CALENDAR_REFRESH_LANE, owner, releasedAt, releasedAt)
    .catch((error: unknown) => logCacheFailure('write', error))
}

async function fetchAndSaveSchedules(
  deps: Deps,
  source: SourceTarget,
  reads: ScheduleRead[],
  fallbackRange: CalendarRange,
  now: number,
  existingByKey: ReadonlyMap<string, CalendarScheduleRecord>,
): Promise<{
  records: CalendarScheduleRecord[]
  failures: Array<{ mediaKey: string; reason: unknown }>
}> {
  if (reads.length === 0) return { records: [], failures: [] }
  const byTitle = new Map<string, { kind: MediaKind; id: number; range: CalendarRange }>()
  for (const read of reads) {
    const range = read.fetchRange ?? read.period ?? fallbackRange
    const existing = byTitle.get(read.mediaKey)
    if (existing) {
      if (range.from < existing.range.from) existing.range.from = range.from
      if (range.to > existing.range.to) existing.range.to = range.to
    } else {
      byTitle.set(read.mediaKey, { kind: read.kind, id: read.tmdbId, range: { ...range } })
    }
  }
  const queries = [...byTitle.values()]
  let settled: Array<PromiseSettledResult<MediaSchedule>>
  try {
    settled = deps.mediaProvider.schedules
      ? await deps.mediaProvider.schedules(source, queries)
      : await Promise.allSettled(
          queries.map(({ kind, id, range }) => deps.mediaProvider.schedule(source, kind, id, range)),
        )
  } catch (reason) {
    settled = queries.map((): PromiseRejectedResult => ({ status: 'rejected', reason }))
  }
  const byTitleResult = new Map([...byTitle.keys()].map((key, index) => [key, settled[index]]))

  const succeeded: StoredScheduleRecord[] = []
  const failedRecords: CalendarScheduleRecord[] = []
  const failures: Array<{ mediaKey: string; reason: unknown }> = []
  let busy: MetadataBusyError | undefined

  for (const read of reads) {
    const result = byTitleResult.get(read.mediaKey) as PromiseSettledResult<MediaSchedule>
    if (result.status === 'rejected') {
      const reason = result.reason as unknown
      failures.push({ mediaKey: read.mediaKey, reason })
      if (reason instanceof MetadataBusyError && reason.retryAfterSeconds > (busy?.retryAfterSeconds ?? 0)) {
        busy = reason
      }
      const previous = existingByKey.get(read.key)
      const failureCount = (previous?.failureCount ?? 0) + 1
      const retryAt = now + failureBackoffMs(failureCount, reason)
      const updatedAt = previous?.schedule ? previous.updatedAt : now
      failedRecords.push({ key: read.key, schedule: previous?.schedule ?? null, updatedAt, retryAt, failureCount })
      continue
    }
    const mediaSchedule = result.value
    const period = read.fetchRange ?? read.period
    const schedule =
      read.kind === 'tv' && period
        ? {
            ...mediaSchedule,
            coveredThrough: period.to,
            episodes: mediaSchedule.episodes.filter(
              (episode) => episode.date >= period.from && episode.date <= period.to,
            ),
          }
        : mediaSchedule
    succeeded.push({ key: read.key, schedule, updatedAt: now, retryAt: 0, failureCount: 0 })
  }

  if (failures.length > 0) {
    console.warn(
      JSON.stringify({
        event: 'calendar.schedule.unavailable',
        failed: failures.length,
        total: reads.length,
        mediaKeys: failures.slice(0, 20).map((failure) => failure.mediaKey),
        errorClass: failures[0].reason instanceof Error ? failures[0].reason.name : 'UnknownError',
      }),
    )
  }

  if (busy) await noteMetadataBusy(deps, busy, now)

  const withTimes = busy
    ? { records: succeeded, changed: [] }
    : await attachAirTimes(deps, succeeded, MAX_AIR_TIME_SERIES, now)

  const toSave = [...withTimes.records, ...failedRecords.map((record) => ({ ...record, schedule: null }))]
  if (toSave.length > 0) {
    await deps.calendarSchedulesRepo.save(toSave).catch((error: unknown) => logCacheFailure('write', error))
  }
  return {
    records: [...withTimes.records, ...failedRecords],
    failures,
  }
}

async function attachAirTimes(
  deps: Deps,
  records: StoredScheduleRecord[],
  limit = MAX_AIR_TIME_SERIES,
  now = Date.now(),
): Promise<{ records: StoredScheduleRecord[]; changed: StoredScheduleRecord[] }> {
  const candidates = records.filter((record) => hasUpcomingAirTimes(record.schedule, now)).slice(0, limit)
  if (candidates.length === 0 || !deps.airTimes) return { records, changed: [] }

  const baseUrl = (await addonSources(deps, 'tvmaze'))?.tvmaze
  if (!baseUrl) return { records, changed: [] }

  const updated = new Map<string, StoredScheduleRecord>()
  await Promise.all(
    candidates.map(async (record) => {
      const ids = record.schedule.externalIds
      if (!ids) return
      let allTimes: Map<string, string>
      try {
        allTimes = await deps.airTimes.airTimes(baseUrl, ids)
      } catch (error) {
        // Air times are an extra: while AirMeta is busy the schedule shows without them.
        if (await noteMetadataBusy(deps, error, now)) return
        throw error
      }
      const airTimes: Record<string, string> = {}
      for (const episode of record.schedule.episodes) {
        const key = episodeKey(episode.seasonNumber, episode.episodeNumber)
        const time = allTimes.get(key)
        if (time) airTimes[key] = time
      }
      updated.set(record.key, {
        ...record,
        schedule: { ...record.schedule, airTimes },
      })
    }),
  )
  return {
    records: records.map((record) => updated.get(record.key) ?? record),
    changed: [...updated.values()],
  }
}

function buildScheduleReads(
  source: SourceTarget,
  titles: ScheduleTitle[],
  periods: CalendarRange[],
  today: string,
): ScheduleRead[] {
  const current = quarterContaining(today)
  const next = nextQuarter(current)
  const requestedNext = periods.some(({ from }) => from === next.from)
  const ranges = new Map<string, Pick<ScheduleRead, 'period' | 'fetchRange' | 'requiredThrough'>>()
  for (const period of periods) {
    const active = period.from === current.from || period.from === next.from
    const cachePeriod = active ? current : period
    ranges.set(cachePeriod.from, {
      period: cachePeriod,
      ...(active ? { fetchRange: { from: current.from, to: next.to } } : {}),
      ...(active && requestedNext ? { requiredThrough: next.to } : {}),
    })
  }
  return titles.flatMap((title) =>
    title.kind === 'movie'
      ? [{ ...title, period: null, key: calendarScheduleKey(source.baseUrl, title.mediaKey, null) }]
      : [...ranges.values()].map((range) => ({
          ...title,
          ...range,
          key: calendarScheduleKey(source.baseUrl, title.mediaKey, range.period),
        })),
  )
}

function mergeSchedulesByTitle(
  titles: ScheduleTitle[],
  requests: ScheduleRead[],
  byKey: Map<string, CalendarScheduleRecord>,
): Map<string, MediaSchedule> {
  const keysByMedia = new Map<string, string[]>()
  for (const request of requests) {
    const list = keysByMedia.get(request.mediaKey) ?? []
    list.push(request.key)
    keysByMedia.set(request.mediaKey, list)
  }
  const merged = new Map<string, MediaSchedule>()
  for (const title of titles) {
    const records = (keysByMedia.get(title.mediaKey) ?? [])
      .map((key) => byKey.get(key))
      .filter((record): record is StoredScheduleRecord => Boolean(record?.schedule))
    if (records.length === 0) continue
    if (records.length === 1) {
      merged.set(title.mediaKey, records[0].schedule)
      continue
    }
    const seen = new Set<string>()
    const episodes: MediaSchedule['episodes'] = []
    const airTimes: Record<string, string> = {}
    let hasAirTimes = false
    for (const { schedule } of records) {
      for (const episode of schedule.episodes) {
        const key = episodeKey(episode.seasonNumber, episode.episodeNumber)
        if (seen.has(key)) continue
        seen.add(key)
        episodes.push(episode)
      }
      if (schedule.airTimes) {
        hasAirTimes = true
        Object.assign(airTimes, schedule.airTimes)
      }
    }
    merged.set(title.mediaKey, {
      ...records[0].schedule,
      episodes,
      ...(hasAirTimes ? { airTimes } : {}),
    })
  }
  return merged
}

function failureBackoffMs(failureCount: number, reason: unknown): number {
  if (reason instanceof UpstreamNotFoundError) return MAX_BACKOFF_MS
  const exponential = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, failureCount - 1))
  if (reason instanceof MetadataBusyError) {
    return Math.max(exponential, reason.retryAfterSeconds * 1000)
  }
  return exponential
}

function isEndedPeriod(period: CalendarRange | null, today: string): boolean {
  return period !== null && period.to < today
}

function isStale(record: CalendarScheduleRecord, read: ScheduleRead, now: number): boolean {
  if (!record.schedule) return record.retryAt <= now
  if (read.requiredThrough && (record.schedule.coveredThrough ?? read.period?.to ?? '') < read.requiredThrough)
    return true
  if (record.schedule.ended) return false
  const today = isoDate(now)
  const near = isoDate(now + 2 * DAY_MS)
  const airsSoon = [...record.schedule.episodes, ...record.schedule.releases].some(
    ({ date }) => date >= today && date <= near,
  )
  return record.updatedAt <= now - (airsSoon ? NEAR_AIR_DATE_FRESH_MS : DAY_MS)
}

function hasUpcomingAirTimes(schedule: MediaSchedule, now: number): boolean {
  const today = isoDate(now)
  const nextWeek = isoDate(now + 7 * DAY_MS)
  return Boolean(schedule.externalIds && schedule.episodes.some(({ date }) => date >= today && date <= nextWeek))
}

function isoDate(now: number): string {
  return new Date(now).toISOString().slice(0, 10)
}

/** Calendar quarter containing `date` (`YYYY-MM-DD`). */
function quarterContaining(date: string): CalendarRange {
  const quarterMonth = Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3 + 1
  const from = `${date.slice(0, 4)}-${String(quarterMonth).padStart(2, '0')}-01`
  const end = new Date(`${from}T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + 3, 0)
  return { from, to: end.toISOString().slice(0, 10) }
}

function nextQuarter(quarter: CalendarRange): CalendarRange {
  const start = new Date(`${quarter.from}T00:00:00Z`)
  start.setUTCMonth(start.getUTCMonth() + 3)
  return quarterContaining(start.toISOString().slice(0, 10))
}

/** One or two calendar quarters that cover `range`, so cross-quarter weeks reuse quarter caches. */
export function seriesPeriods(range: CalendarRange): CalendarRange[] {
  const first = quarterContaining(range.from)
  if (range.to <= first.to) return [first]
  const second = quarterContaining(range.to)
  return first.from === second.from ? [first] : [first, second]
}

function logCacheFailure(operation: 'read' | 'write', error: unknown): void {
  console.warn(
    JSON.stringify({
      event: 'calendar.schedule.cache_failed',
      operation,
      errorClass: error instanceof Error ? error.name : 'UnknownError',
    }),
  )
}
