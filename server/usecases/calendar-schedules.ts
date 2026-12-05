import { episodeKey, type MediaSchedule } from '@server/domain/calendar'
import { parseTmdbMediaKey } from '@shared/media-key'
import type { CalendarRange, MediaKind } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'
import { addonSources } from './metadata-addon-state'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import type { CalendarScheduleRecord, SourceTarget } from './ports'

const FRESH_MS = 6 * 60 * 60 * 1000
const ENDED_FRESH_MS = 7 * 24 * 60 * 60 * 1000
const RETAIN_MS = 30 * 24 * 60 * 60 * 1000
// Refresh or backfill a bounded number of titles within the Worker's post-response window
// (one AirMeta batch of 50, avoiding burst rate limits).
const REFRESH_LIMIT = 50
// Warm a bounded number of titles per scheduled metadata refresh pass.
const WARM_LIMIT = 100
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
}

export type DeferCalendarRefresh = (refresh: () => Promise<void>) => void

export async function readCalendarSchedules(
  deps: Deps,
  source: SourceTarget,
  titles: ScheduleTitle[],
  range: CalendarRange,
  defer?: DeferCalendarRefresh,
  now = Date.now(),
): Promise<Map<string, MediaSchedule>> {
  const periods = seriesPeriods(range)
  const requests = buildScheduleReads(source, titles, periods)
  const oldest = now - RETAIN_MS
  const cached = await deps.calendarSchedulesRepo
    .list(
      requests.map(({ key }) => key),
      oldest,
    )
    .catch((error: unknown) => {
      logCacheFailure('read', error)
      return []
    })
  const byKey = new Map(cached.map((record) => [record.key, record]))
  const stale = requests
    .filter(({ key }) => {
      const record = byKey.get(key)
      return record ? isStale(record, now) : false
    })
    .sort((a, b) => (byKey.get(a.key)?.updatedAt ?? now) - (byKey.get(b.key)?.updatedAt ?? now))
    .slice(0, REFRESH_LIMIT)
  const missing = requests.filter(({ key }) => !byKey.has(key))
  const deferMissing = Boolean(defer && byKey.size > 0)
  const syncMissing = deferMissing ? [] : missing
  const missingKeys = new Set(syncMissing.map(({ key }) => key))
  const { records, failures, airTimeLookups } = await fetchAndSaveSchedules(
    deps,
    source,
    syncMissing,
    range,
    now,
    oldest,
  )
  for (const record of records) byKey.set(record.key, record)
  if (byKey.size === 0 && failures.length > 0) throw failures[0].reason

  // Legacy cached rows written before airTimes caching: fill once and persist within the per-request cap.
  const remainingAirTimeBudget = MAX_AIR_TIME_SERIES - airTimeLookups
  const needsAirTimes =
    remainingAirTimeBudget > 0
      ? requests
          .flatMap(({ key, kind }) => {
            if (kind !== 'tv' || missingKeys.has(key)) return []
            const record = byKey.get(key)
            if (!record || record.schedule.airTimes !== undefined) return []
            if (!record.schedule.externalIds || record.schedule.episodes.length === 0) return []
            return [record]
          })
          .slice(0, remainingAirTimeBudget)
      : []
  if (needsAirTimes.length > 0 && !deferMissing) {
    const filled = await attachAirTimes(deps, needsAirTimes, remainingAirTimeBudget)
    if (filled.changed.length > 0) {
      for (const record of filled.changed) byKey.set(record.key, record)
      await deps.calendarSchedulesRepo
        .save(filled.changed, oldest)
        .catch((error: unknown) => logCacheFailure('write', error))
    }
  }

  const backgroundReads = deferMissing ? [...missing, ...stale].slice(0, REFRESH_LIMIT) : stale
  if (defer && (backgroundReads.length > 0 || (deferMissing && needsAirTimes.length > 0))) {
    defer(async () => {
      const bgNow = Date.now()
      const bgOldest = bgNow - RETAIN_MS
      if (backgroundReads.length > 0) {
        await fetchAndSaveSchedules(deps, source, backgroundReads, range, bgNow, bgOldest)
      }
      if (deferMissing && needsAirTimes.length > 0) {
        const filled = await attachAirTimes(deps, needsAirTimes, remainingAirTimeBudget)
        if (filled.changed.length > 0) {
          await deps.calendarSchedulesRepo
            .save(filled.changed, bgOldest)
            .catch((error: unknown) => logCacheFailure('write', error))
        }
      }
    })
  }

  return mergeSchedulesByTitle(titles, requests, byKey)
}

/**
 * Pre-warms and refreshes `calendar_schedules` for every saved, watched, or followed film and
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

  let source: SourceTarget
  try {
    source = await resolveSourceTarget(deps, 'tmdb')
  } catch {
    return { warmed: 0, failed: 0 }
  }

  const now = nowDate.getTime()
  const today = nowDate.toISOString().slice(0, 10)
  const current = quarterContaining(today)
  const next = nextQuarter(current)
  const oldest = now - RETAIN_MS
  const seenLanguages = (await deps.calendarSchedulesRepo.listLanguages?.().catch(() => [])) ?? []
  const languages = [...new Set([...seenLanguages, source.language])]

  let remaining = WARM_LIMIT
  let warmed = 0
  let failed = 0
  for (const language of languages) {
    if (remaining <= 0) break
    // A batch AirMeta refused for budget holds the cooldown; the next pass warms the rest.
    if ((await metadataCooldownUntil(deps, Date.now())) !== null) break
    const langSource = language === source.language ? source : { ...source, language }
    const requests = buildScheduleReads(langSource, titles, [current, next])
    const cached = await deps.calendarSchedulesRepo
      .list(
        requests.map(({ key }) => key),
        oldest,
      )
      .catch((error: unknown) => {
        logCacheFailure('read', error)
        return []
      })
    const byKey = new Map(cached.map((record) => [record.key, record]))
    const missing = requests.filter(({ key }) => !byKey.has(key))
    const stale = requests
      .filter(({ key }) => {
        const record = byKey.get(key)
        return record ? isStale(record, now) : false
      })
      .sort((a, b) => (byKey.get(a.key)?.updatedAt ?? now) - (byKey.get(b.key)?.updatedAt ?? now))
    const batch = [...missing, ...stale].slice(0, remaining)
    if (batch.length === 0) continue
    const result = await fetchAndSaveSchedules(deps, langSource, batch, current, now, oldest)
    warmed += result.records.length
    failed += result.failures.length
    remaining -= batch.length
  }
  return { warmed, failed }
}

/** Pre-warms a single title's schedule for the current quarter after a save or follow action. */
export async function warmCalendarTitle(deps: Deps, userId: string, title: ScheduleTitle): Promise<void> {
  if (!deps.calendarSchedulesRepo) return
  try {
    // Background work: it leaves AirMeta alone while it is cooling down.
    if ((await metadataCooldownUntil(deps, Date.now())) !== null) return
    const source = await resolveSourceTarget(deps, 'tmdb', { userId })
    const now = Date.now()
    const current = quarterContaining(new Date(now).toISOString().slice(0, 10))
    const reads = buildScheduleReads(source, [title], [current])
    await fetchAndSaveSchedules(deps, source, reads, current, now, now - RETAIN_MS)
  } catch (error) {
    if (await noteMetadataBusy(deps, error, Date.now())) return
    logCacheFailure('write', error)
  }
}

async function fetchAndSaveSchedules(
  deps: Deps,
  source: SourceTarget,
  reads: ScheduleRead[],
  fallbackRange: CalendarRange,
  now: number,
  oldest: number,
): Promise<{
  records: CalendarScheduleRecord[]
  failures: Array<{ mediaKey: string; reason: unknown }>
  airTimeLookups: number
}> {
  if (reads.length === 0) return { records: [], failures: [], airTimeLookups: 0 }
  const settled = deps.mediaProvider.schedules
    ? await deps.mediaProvider.schedules(
        source,
        reads.map(({ kind, tmdbId, period }) => ({ kind, id: tmdbId, range: period ?? fallbackRange })),
      )
    : await Promise.allSettled(
        reads.map(({ kind, tmdbId, period }) =>
          deps.mediaProvider.schedule(source, kind, tmdbId, period ?? fallbackRange),
        ),
      )

  const records: CalendarScheduleRecord[] = []
  const failures: Array<{ mediaKey: string; reason: unknown }> = []
  for (let index = 0; index < settled.length; index += 1) {
    const result = settled[index]
    const read = reads[index]
    if (result.status === 'rejected') {
      failures.push({ mediaKey: read.mediaKey, reason: result.reason as unknown })
      continue
    }
    const mediaSchedule = result.value
    const period = read.period
    const schedule =
      read.kind === 'tv' && period
        ? {
            ...mediaSchedule,
            episodes: mediaSchedule.episodes.filter(
              (episode) => episode.date >= period.from && episode.date <= period.to,
            ),
          }
        : mediaSchedule
    records.push({ key: read.key, schedule, updatedAt: now })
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

  const withTimes = await attachAirTimes(deps, records, MAX_AIR_TIME_SERIES)
  if (withTimes.records.length > 0) {
    await deps.calendarSchedulesRepo
      .save(withTimes.records, oldest)
      .catch((error: unknown) => logCacheFailure('write', error))
  }
  return { records: withTimes.records, failures, airTimeLookups: withTimes.changed.length }
}

async function attachAirTimes(
  deps: Deps,
  records: CalendarScheduleRecord[],
  limit = MAX_AIR_TIME_SERIES,
): Promise<{ records: CalendarScheduleRecord[]; changed: CalendarScheduleRecord[] }> {
  const candidates = records
    .filter((record) => record.schedule.episodes.length > 0 && Boolean(record.schedule.externalIds))
    .slice(0, limit)
  if (candidates.length === 0 || !deps.airTimes) return { records, changed: [] }

  const baseUrl = (await addonSources(deps, 'tvmaze'))?.tvmaze
  if (!baseUrl) return { records, changed: [] }

  const updated = new Map<string, CalendarScheduleRecord>()
  await Promise.all(
    candidates.map(async (record) => {
      const ids = record.schedule.externalIds
      if (!ids) return
      let allTimes: Map<string, string>
      try {
        allTimes = await deps.airTimes.airTimes(baseUrl, ids)
      } catch (error) {
        // Air times are an extra: while AirMeta is busy the schedule shows without them.
        if (await noteMetadataBusy(deps, error, Date.now())) return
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

function buildScheduleReads(source: SourceTarget, titles: ScheduleTitle[], periods: CalendarRange[]): ScheduleRead[] {
  const reads: ScheduleRead[] = []
  for (const title of titles) {
    if (title.kind === 'movie') {
      reads.push({
        ...title,
        period: null,
        key: JSON.stringify([source.baseUrl, source.language, title.mediaKey, null]),
      })
      continue
    }
    for (const period of periods) {
      reads.push({
        ...title,
        period,
        key: JSON.stringify([source.baseUrl, source.language, title.mediaKey, period]),
      })
    }
  }
  return reads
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
      .filter((record): record is CalendarScheduleRecord => Boolean(record))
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

function isStale(record: CalendarScheduleRecord, now: number): boolean {
  return record.updatedAt <= now - (record.schedule.ended ? ENDED_FRESH_MS : FRESH_MS)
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
