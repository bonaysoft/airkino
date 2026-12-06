import { zValidator } from '@hono/zod-validator'
import { LIBRARY_TITLE_KINDS, LIBRARY_TITLE_SORTS } from '@shared/types/library'
import type { Hono } from 'hono'
import { z } from 'zod'
import { listRecentLibraryTitles } from '../usecases/home'
import { listLibraryTitles } from '../usecases/library-titles'
import type { LibraryEnv } from './env'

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
}
