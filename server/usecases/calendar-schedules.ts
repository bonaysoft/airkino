import type { MediaSchedule } from '@server/domain/calendar'
import type { CalendarRange, MediaKind } from '@shared/types'
import type { Deps } from './deps'
import type { CalendarScheduleRecord, SourceTarget } from './ports'

const FRESH_MS = 6 * 60 * 60 * 1000
const RETAIN_MS = 7 * 24 * 60 * 60 * 1000
// Refresh a bounded number of titles within the Worker's post-response window.
const REFRESH_LIMIT = 24

interface ScheduleTitle {
  mediaKey: string
  kind: MediaKind
  tmdbId: number
}

export type DeferCalendarRefresh = (refresh: () => Promise<void>) => void

export async function readCalendarSchedules(
  deps: Deps,
  source: SourceTarget,
  titles: ScheduleTitle[],
  range: CalendarRange,
  defer?: DeferCalendarRefresh,
): Promise<Map<string, MediaSchedule>> {
  const now = Date.now()
  const period = seriesPeriod(range)
  const requests = titles.map((title) => ({
    ...title,
    key: JSON.stringify([source.baseUrl, source.language, title.mediaKey, title.kind === 'tv' ? period : null]),
  }))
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
    .filter(({ key }) => (byKey.get(key)?.updatedAt ?? now) <= now - FRESH_MS)
    .sort((a, b) => (byKey.get(a.key)?.updatedAt ?? now) - (byKey.get(b.key)?.updatedAt ?? now))
    .slice(0, REFRESH_LIMIT)
  const missing = requests.filter(({ key }) => !byKey.has(key))

  async function fetchSchedules(reads: typeof requests) {
    const settled = await Promise.allSettled(
      reads.map(async ({ key, kind, tmdbId }): Promise<CalendarScheduleRecord> => {
        const mediaSchedule = await deps.mediaProvider.schedule(source, kind, tmdbId, kind === 'tv' ? period : range)
        const schedule =
          kind === 'tv'
            ? {
                ...mediaSchedule,
                episodes: mediaSchedule.episodes.filter(
                  (episode) => episode.date >= period.from && episode.date <= period.to,
                ),
              }
            : mediaSchedule
        return { key, schedule, updatedAt: now }
      }),
    )
    const records = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
    const failures = settled.flatMap((result, index) =>
      result.status === 'rejected' ? [{ mediaKey: reads[index].mediaKey, reason: result.reason as unknown }] : [],
    )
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
    if (records.length > 0) {
      await deps.calendarSchedulesRepo.save(records, oldest).catch((error: unknown) => logCacheFailure('write', error))
    }
    return { records, failures }
  }

  const { records, failures } = await fetchSchedules(missing)
  for (const record of records) byKey.set(record.key, record)
  if (byKey.size === 0 && failures.length > 0) throw failures[0].reason
  if (defer && stale.length > 0) {
    defer(async () => {
      await fetchSchedules(stale)
    })
  }
  return new Map(
    requests.flatMap(({ key, mediaKey }) => {
      const record = byKey.get(key)
      return record ? [[mediaKey, record.schedule] as const] : []
    }),
  )
}

/** Month and week views usually reuse the same season lookup across a calendar quarter. */
function seriesPeriod(range: CalendarRange): CalendarRange {
  const quarterMonth = Math.floor((Number(range.from.slice(5, 7)) - 1) / 3) * 3 + 1
  const from = `${range.from.slice(0, 4)}-${String(quarterMonth).padStart(2, '0')}-01`
  const end = new Date(`${from}T00:00:00Z`)
  end.setUTCMonth(end.getUTCMonth() + 3, 0)
  const to = end.toISOString().slice(0, 10)
  return range.to <= to ? { from, to } : range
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
