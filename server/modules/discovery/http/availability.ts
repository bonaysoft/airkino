import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import { viewer } from '@server/modules/acquisition'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import {
  AvailabilityKeyError,
  type AvailabilityLinks,
  getSeasonAvailability,
  getTitleAvailability,
  MAX_AVAILABILITY_TITLES,
} from '../usecases/availability'
import type { DiscoveryEnv } from './env'

const titlesQuerySchema = z
  .object({
    mediaKeys: z
      .string()
      .trim()
      .min(1)
      .transform((value) => value.split(',').map((key) => key.trim()))
      .pipe(z.array(z.string().min(1).max(100)).min(1).max(MAX_AVAILABILITY_TITLES)),
  })
  .strict()
const seasonParamsSchema = z.object({
  tmdbId: z.coerce.number().int().positive(),
  seasonNumber: z.coerce.number().int().min(0).max(1000),
})

/** What members can watch, keyed by TMDB film and series ids (see domain/availability.ts). */
export function registerAvailabilityRoutes(routes: Hono<DiscoveryEnv>) {
  routes.get('/availability', zValidator('query', titlesQuerySchema), async (c) => {
    try {
      const items = await getTitleAvailability(
        c.get('deps'),
        viewer(c),
        c.req.valid('query').mediaKeys,
        availabilityLinks(c),
      )
      c.header('Cache-Control', 'private, no-store')
      return c.json({ items })
    } catch (error) {
      if (error instanceof AvailabilityKeyError) return problem(c, 422, 'validation-error', error.message)
      throw error
    }
  })

  routes.get(
    '/availability/series/:tmdbId/seasons/:seasonNumber',
    zValidator('param', seasonParamsSchema),
    async (c) => {
      const season = await getSeasonAvailability(c.get('deps'), viewer(c), c.req.valid('param'), availabilityLinks(c))
      c.header('Cache-Control', 'private, no-store')
      return c.json(season)
    },
  )
}

export function availabilityLinks(c: Context<DiscoveryEnv>): AvailabilityLinks {
  const api = `${new URL(c.req.url).origin}/api`
  return {
    mediaFileStream: (fileId) => `${api}/media-files/${fileId}/stream`,
    downloadFiles: (downloadId) => `${api}/downloads/${downloadId}/files`,
    downloadFileStream: (downloadId, fileIdx) => `${api}/downloads/${downloadId}/files/${fileIdx}/stream`,
  }
}
