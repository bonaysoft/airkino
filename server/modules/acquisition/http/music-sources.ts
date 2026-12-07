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

  routes.post('/music-sources/:id/health-checks', zValidator('param', idParamsSchema), async (c) => {
    const { id } = c.req.valid('param')
    const check = await checkMusicSourceHealth(c.get('deps'), c.env, id)
    c.header('Location', new URL(`/api/music-sources/${id}`, c.req.url).toString())
    return c.json(check, 201)
  })
}
