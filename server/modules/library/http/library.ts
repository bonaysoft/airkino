import { zValidator } from '@hono/zod-validator'
import { pageRepresentation, setPageLinks } from '@server/kernel/http'
import { getMediaKeyLibraryKind } from '@shared/media-key'
import { LIBRARY_MARK_ORDERS, LIBRARY_TITLE_KINDS, LIBRARY_TITLE_SORTS } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import { listRecentLibraryTitles } from '../usecases/home'
import { listLibraryTitles } from '../usecases/library-titles'
import {
  deleteLibraryState,
  type LibraryState,
  listLibrary,
  listLibraryStates,
  savedReadingCard,
  saveLibraryState,
  setWatchedState,
} from '../usecases/member-state'
import type { LibraryEnv } from './env'
import { mediaKeyParamsSchema } from './schemas'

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

const libraryResourceStateSchema = z.object({
  status: z.enum(['saved', 'watched']).default('saved'),
  language: z.string().trim().min(2).optional(),
  readingPreview: z
    .object({ title: z.string().trim().min(1).max(500), coverUrl: z.string().max(2048).nullable() })
    .optional(),
})
export function registerLibraryRoutes(routes: Hono<LibraryEnv>) {
  // What the drive holds: every member browses the household's films and series.
  routes.get('/library/titles', zValidator('query', libraryTitlesQuerySchema), async (c) => {
    const query = c.req.valid('query')
    const titles = await listLibraryTitles(c.get('deps'), query)
    c.header('Cache-Control', 'private, no-store')
    return c.json(titles)
  })

  // The drive's newest additions for Home, with the episodes a series gained.
  routes.get('/library/recent-titles', zValidator('query', recentTitlesQuerySchema), async (c) => {
    const { limit } = c.req.valid('query')
    const titles = await listRecentLibraryTitles(c.get('deps'), limit)
    c.header('Cache-Control', 'private, no-store')
    return c.json(titles)
  })

  routes.get('/library/items', zValidator('query', libraryQuerySchema), async (c) => {
    const page = await listLibrary(c.get('deps'), c.get('user').id, c.req.valid('query'))
    setPageLinks(c, c.req.valid('query'), page.totalResults)
    return c.json(pageRepresentation(page.items, page.page, page.pageSize, page.totalResults, page.totalPages))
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
      const options = { language: input.language, readingPreview: input.readingPreview }
      const row =
        input.status === 'watched'
          ? await setWatchedState(deps, userId, input, true, undefined, options)
          : ((await setWatchedState(deps, userId, input, false, undefined, options)) ??
            (await saveLibraryState(deps, userId, input, undefined, options)))

      if (!row) return c.json({ error: 'Library item not found.' }, 404)
      return c.json({ ...toLibraryStateResponse(row), readingCard: await savedReadingCard(deps, row) })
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
