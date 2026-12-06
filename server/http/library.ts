import { zValidator } from '@hono/zod-validator'
import { calendarRangeDays } from '@server/domain/calendar'
import { listCalendarEntries } from '@server/usecases/calendar'
import { warmCalendarTitle } from '@server/usecases/calendar-schedules'
import { listRecentLibraryTitles } from '@server/usecases/home'
import {
  deleteLibraryState,
  type LibraryState,
  listLibrary,
  listLibraryStates,
  saveLibraryState,
  setWatchedState,
} from '@server/usecases/library'
import { listLibraryTitles } from '@server/usecases/library-titles'
import { fillSavedReadingCard } from '@server/usecases/reading-cards'
import { getMediaKeyLibraryKind } from '@shared/media-key'
import { CALENDAR_MAX_RANGE_DAYS, LIBRARY_MARK_ORDERS, LIBRARY_TITLE_KINDS, LIBRARY_TITLE_SORTS } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import { mediaKeyParamsSchema } from './books'
import type { AppEnv } from './context'
import { pageRepresentation, setPageLinks } from './protocol'

const libraryQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(36),
  language: z.string().trim().min(2).optional(),
  kind: z.enum(['all', 'movie', 'tv', 'music', 'book']).default('all'),
  status: z.enum(['all', 'saved', 'unwatched', 'watched']).default('all'),
  onlyInLibrary: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
  orderBy: z.enum(LIBRARY_MARK_ORDERS).optional(),
})

const libraryTitlesQuerySchema = z
  .object({
    kind: z.enum(LIBRARY_TITLE_KINDS).default('all'),
    genre: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(LIBRARY_TITLE_SORTS).default('added'),
    language: z.string().trim().min(2).optional(),
  })
  .strict()

const recentTitlesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(40).default(20),
    language: z.string().trim().min(2).optional(),
  })
  .strict()

const calendarDate = z.iso.date()
const calendarQuerySchema = z
  .object({
    from: calendarDate,
    to: calendarDate,
    language: z.string().trim().min(2).optional(),
  })
  .refine((value) => value.from <= value.to, { path: ['to'], message: 'to must not be before from' })
  .refine((value) => calendarRangeDays(value) <= CALENDAR_MAX_RANGE_DAYS, {
    path: ['to'],
    message: `The range may cover at most ${CALENDAR_MAX_RANGE_DAYS} days`,
  })

const libraryResourceStateSchema = z.object({
  status: z.enum(['saved', 'watched']).default('saved'),
  language: z.string().trim().min(2).optional(),
  readingPreview: z
    .object({ title: z.string().trim().min(1).max(500), coverUrl: z.string().max(2048).nullable() })
    .optional(),
})
export function registerLibraryRoutes(routes: Hono<AppEnv>) {
  // What the drive holds: every member browses the household's films and series.
  routes.get('/library/titles', zValidator('query', libraryTitlesQuerySchema), async (c) => {
    const query = c.req.valid('query')
    const titles = await listLibraryTitles(c.get('deps'), query, { userId: c.get('user').id, language: query.language })
    c.header('Cache-Control', 'private, no-store')
    return c.json(titles)
  })

  // The drive's newest additions for Home, with the episodes a series gained.
  routes.get('/library/recent-titles', zValidator('query', recentTitlesQuerySchema), async (c) => {
    const { limit, language } = c.req.valid('query')
    const titles = await listRecentLibraryTitles(c.get('deps'), limit, { userId: c.get('user').id, language })
    c.header('Cache-Control', 'private, no-store')
    return c.json(titles)
  })

  routes.get('/library/items', zValidator('query', libraryQuerySchema), async (c) => {
    const page = await listLibrary(c.get('deps'), c.get('user').id, c.req.valid('query'))
    setPageLinks(c, c.req.valid('query'), page.totalResults)
    return c.json(pageRepresentation(page.items, page.page, page.pageSize, page.totalResults, page.totalPages))
  })

  routes.get('/library/calendar-entries', zValidator('query', calendarQuerySchema), async (c) => {
    const items = await listCalendarEntries(c.get('deps'), c.get('user').id, c.req.valid('query'))
    return c.json({ items })
  })

  routes.get('/library/states', async (c) => {
    const items = await listLibraryStates(c.get('deps'), c.get('user').id)
    return c.json({ items })
  })

  routes.put(
    '/library/items/:mediaKey',
    zValidator('param', mediaKeyParamsSchema),
    zValidator('json', libraryResourceStateSchema),
    async (c) => {
      const mediaKey = decodeRouteMediaKey(c.req.valid('param').mediaKey)
      const kind = getMediaKeyLibraryKind(mediaKey)
      if (!kind) return c.json({ error: 'Library media key is invalid.' }, 422)
      const input = { mediaKey, kind, ...c.req.valid('json') }
      const deps = c.get('deps')
      const userId = c.get('user').id
      const options = {
        language: input.language,
        fillReadingCard: false as const,
        readingPreview: input.readingPreview,
      }
      const row =
        input.status === 'watched'
          ? await setWatchedState(deps, userId, input, true, undefined, options)
          : ((await setWatchedState(deps, userId, input, false, undefined, options)) ??
            (await saveLibraryState(deps, userId, input, undefined, options)))

      if (!row) return c.json({ error: 'Library item not found.' }, 404)

      if ((row.kind === 'movie' || row.kind === 'tv') && row.tmdbId) {
        scheduleBackground(c, () =>
          warmCalendarTitle(deps, userId, {
            mediaKey: row.mediaKey,
            kind: row.kind as 'movie' | 'tv',
            tmdbId: row.tmdbId as number,
          }),
        )
      }

      return c.json({
        ...toLibraryStateResponse(row),
        readingCard: await fillSavedReadingCard(deps, row, input.readingPreview),
      })
    },
  )

  routes.delete('/library/items/:mediaKey', zValidator('param', mediaKeyParamsSchema), async (c) => {
    const mediaKey = decodeRouteMediaKey(c.req.valid('param').mediaKey)
    const kind = getMediaKeyLibraryKind(mediaKey)
    if (!kind) return c.json({ error: 'Library media key is invalid.' }, 422)

    const deleted = await deleteLibraryState(c.get('deps'), c.get('user').id, { mediaKey, kind })
    if (!deleted) return c.json({ error: 'Library item not found.' }, 404)
    return c.json({ mediaKey, kind })
  })
}

function scheduleBackground(c: Context<AppEnv>, work: () => Promise<void>) {
  try {
    c.executionCtx.waitUntil(work())
  } catch {
    // No ExecutionContext when invoked directly without a Worker execution context.
  }
}

function decodeRouteMediaKey(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function toLibraryStateResponse(row: LibraryState) {
  return {
    mediaKey: row.mediaKey,
    id: row.tmdbId,
    kind: row.kind,
    savedAt: row.savedAt,
    watchedAt: row.watchedAt,
    updatedAt: row.updatedAt,
  }
}
