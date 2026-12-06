import { zValidator } from '@hono/zod-validator'
import type { Hono } from 'hono'
import { z } from 'zod'
import { removeFavoriteSong, setFavoriteSong } from '../usecases/song-lists'
import type { ShelfEnv } from './env'
import { mediaKeyParamsSchema } from './schemas'

const favoriteTrackSchema = z.object({
  track: z.object({
    provider: z.string().trim().min(1),
    externalId: z.string().trim().min(1),
    mediaKey: z.string().trim().min(1),
    title: z.string().trim().min(1),
    artists: z.array(z.string()),
    release: z
      .object({
        id: z.string().trim().min(1),
        provider: z.string().trim().min(1),
        externalId: z.string().trim().min(1),
        title: z.string().trim().min(1),
        artists: z.array(z.string()),
        releaseDate: z.string().nullable(),
        releaseType: z.enum([
          'album',
          'single',
          'ep',
          'compilation',
          'soundtrack',
          'live',
          'broadcast',
          'other',
          'unknown',
        ]),
        providerReleaseType: z.string().nullable(),
        coverUrl: z.string().url().nullable(),
        discNumber: z.number().int().positive().nullable(),
        trackNumber: z.number().int().positive().nullable(),
      })
      .nullable(),
    coverUrl: z.string().url().nullable(),
    durationMs: z.number().int().nonnegative().nullable(),
    isrcs: z.array(z.string()),
  }),
})

/** A member's liked songs, from a song's page. */
export function registerFavoriteSongRoutes(routes: Hono<ShelfEnv>) {
  routes.put(
    '/library/music/favorites/tracks/:mediaKey',
    zValidator('param', mediaKeyParamsSchema),
    zValidator('json', favoriteTrackSchema),
    async (c) => {
      const input = c.req.valid('json')
      if (input.track.mediaKey !== c.req.valid('param').mediaKey)
        return c.json({ error: 'Track identity does not match the resource URI.' }, 422)
      await setFavoriteSong(c.get('deps'), c.get('user').id, input.track, true)
      return c.body(null, 204)
    },
  )

  routes.delete('/library/music/favorites/tracks/:mediaKey', zValidator('param', mediaKeyParamsSchema), async (c) => {
    await removeFavoriteSong(c.get('deps'), c.get('user').id, c.req.valid('param').mediaKey)
    return c.body(null, 204)
  })
}
