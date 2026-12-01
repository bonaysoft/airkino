import { buildCalendarEntries, type ScheduledTitle } from '@server/domain/calendar'
import type { CalendarEntry, CalendarRange } from '@shared/types'
import type { Deps } from './deps'
import { getActiveTmdbSource } from './media-sources'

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

  const source = await getActiveTmdbSource(deps, input.language)
  const range = { from: input.from, to: input.to }
  const titles = await Promise.all(
    rows.map(async (row): Promise<ScheduledTitle> => {
      if (!row.tmdbId) throw new Error(`Library item ${row.id} is missing tmdb_id.`)
      return {
        mediaKey: row.mediaKey,
        kind: row.kind,
        tmdbId: row.tmdbId,
        schedule: await deps.mediaProvider.schedule(source, row.kind, row.tmdbId, range),
      }
    }),
  )
  return buildCalendarEntries(titles, range)
}
