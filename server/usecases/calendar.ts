import { buildCalendarEntries, type ScheduledTitle } from '@server/domain/calendar'
import type { CalendarEntry, CalendarRange } from '@shared/types'
import type { Deps } from './deps'
import { resolveSourceTarget } from './media-sources'

/** The release and air dates of the user's own film and series library in the range. */
export async function listCalendarEntries(
  deps: Deps,
  userId: string,
  input: CalendarRange & { language?: string },
): Promise<CalendarEntry[]> {
  const rows = (await deps.libraryRepo.listAll(userId)).flatMap((row) =>
    row.kind === 'movie' || row.kind === 'tv' ? [{ ...row, kind: row.kind }] : [],
  )
  if (rows.length === 0) return []

  const source = await resolveSourceTarget(deps, 'tmdb', { userId, language: input.language })
  const range = { from: input.from, to: input.to }
  for (const row of rows) {
    if (!row.tmdbId) throw new Error(`Library item ${row.id} is missing tmdb_id.`)
  }
  // A title the provider can no longer return (removed upstream, or a transient failure)
  // is left out, so one bad library item does not take down the whole calendar.
  const settled = await Promise.allSettled(
    rows.map(
      async (row): Promise<ScheduledTitle> => ({
        mediaKey: row.mediaKey,
        kind: row.kind,
        tmdbId: row.tmdbId as number,
        schedule: await deps.mediaProvider.schedule(source, row.kind, row.tmdbId as number, range),
      }),
    ),
  )
  const titles = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failures = settled.flatMap((result, index) =>
    result.status === 'rejected' ? [{ mediaKey: rows[index].mediaKey, reason: result.reason as unknown }] : [],
  )
  if (failures.length > 0) {
    console.warn(
      JSON.stringify({
        event: 'calendar.schedule.unavailable',
        failed: failures.length,
        total: rows.length,
        mediaKeys: failures.slice(0, 20).map((failure) => failure.mediaKey),
        errorClass: failures[0].reason instanceof Error ? failures[0].reason.name : 'UnknownError',
      }),
    )
  }
  if (titles.length === 0 && failures.length > 0) throw failures[0].reason
  return buildCalendarEntries(titles, range)
}
