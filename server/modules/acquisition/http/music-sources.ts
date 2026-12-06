import { zValidator } from '@hono/zod-validator'
import { idParamsSchema, requireMergePatch } from '@server/kernel/http'
import type { Hono } from 'hono'
import { z } from 'zod'
import {
  checkMusicSourceHealth,
  deleteMusicSource,
  getMusicSource,
  listMusicSourcePlatforms,
  listMusicSources,
  updateMusicSource,
} from '../usecases/music-sources'
import type { AcquisitionEnv } from './env'

const musicSourcePatchSchema = z
  .object({ enabled: z.boolean().optional(), priority: z.number().int().min(1).max(99).optional() })
  .strict()
  .refine((value) => value.enabled !== undefined || value.priority !== undefined)

/**
 * The instance's music sources (Admin › Indexers › Music sources), administrators only: the music
 * service accounts every song is fetched with. The sign-ins that add them are connector sign-ins
 * (`server/http/connectors.ts`).
 */
export function registerMusicSourceRoutes(routes: Hono<AcquisitionEnv>) {
  routes.get('/music-source-platforms', (c) => c.json({ items: listMusicSourcePlatforms(c.get('deps')) }))

  routes.get('/music-sources', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json({ items: await listMusicSources(c.get('deps')) })
  })

  routes.get('/music-sources/:id', zValidator('param', idParamsSchema), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getMusicSource(c.get('deps'), c.req.valid('param').id))
  })

  routes.patch(
    '/music-sources/:id',
    zValidator('param', idParamsSchema),
    zValidator('json', musicSourcePatchSchema),
    async (c) => {
      const unsupported = requireMergePatch(c)
      if (unsupported) return unsupported
      return c.json(await updateMusicSource(c.get('deps'), c.req.valid('param').id, c.req.valid('json')))
    },
  )

  routes.delete('/music-sources/:id', zValidator('param', idParamsSchema), async (c) => {
    await deleteMusicSource(c.get('deps'), c.req.valid('param').id)
    return c.body(null, 204)
  })

  // A health check signs in to the source's account now and records whether it still works.
  routes.post('/music-sources/:id/health-checks', zValidator('param', idParamsSchema), async (c) => {
    const check = await checkMusicSourceHealth(c.get('deps'), c.env, c.req.valid('param').id)
    return c.json(check, 201)
  })
}
