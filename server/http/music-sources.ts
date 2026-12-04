import { zValidator } from '@hono/zod-validator'
import {
  getConnectorChallengeResponse,
  getMusicSourceSignIn,
  startMusicSourceSignIn,
  submitConnectorChallengeResponse,
} from '@server/usecases/connector-auth'
import {
  checkMusicSourceHealth,
  deleteMusicSource,
  getMusicSource,
  listMusicSourcePlatforms,
  listMusicSources,
  updateMusicSource,
} from '@server/usecases/music-sources'
import { ResourceConflictError } from '@server/usecases/resource-errors'
import type { MusicSourceSignIn } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem, requireMergePatch } from './protocol'
import { idParamsSchema } from './schemas'

const signInInputSchema = z.record(z.string(), z.string()).default({})

const signInSchema = z.object({
  platform: z.string().trim().min(1),
  method: z.string().trim().min(1),
  input: signInInputSchema,
})

const challengeResponseSchema = z.object({ input: signInInputSchema }).strict()

const musicSourcePatchSchema = z
  .object({ enabled: z.boolean().optional(), priority: z.number().int().min(1).max(99).optional() })
  .strict()
  .refine((value) => value.enabled !== undefined || value.priority !== undefined)

/**
 * The instance's music sources (Admin › Indexers › Music sources), administrators only: the music
 * service accounts every song is fetched with, and the sign-ins that add them.
 */
export function registerMusicSourceRoutes(routes: Hono<AppEnv>) {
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

  routes.post('/music-source-sign-ins', zValidator('json', signInSchema), async (c) => {
    const result = await startMusicSourceSignIn(c.get('deps'), c.env, c.get('user').id, c.req.valid('json'))
    c.header('Location', `/api/music-source-sign-ins/${result.attempt.id}`)
    return c.json(signInRepresentation(c, result), 201)
  })

  routes.get('/music-source-sign-ins/:id', zValidator('param', idParamsSchema), async (c) => {
    c.header('Cache-Control', 'no-store')
    const result = await getMusicSourceSignIn(c.get('deps'), c.get('user').id, c.req.valid('param').id)
    return c.json(signInRepresentation(c, result))
  })

  routes.put(
    '/music-source-sign-ins/:id/challenge-response',
    zValidator('param', idParamsSchema),
    zValidator('json', challengeResponseSchema),
    async (c) => {
      try {
        const result = await submitConnectorChallengeResponse(
          c.get('deps'),
          c.env,
          c.get('user').id,
          c.req.valid('param').id,
          c.req.valid('json').input,
          'music_source',
        )
        const self = new URL(c.req.url).toString()
        c.header('Location', self)
        return c.json(
          { ...result.response, links: { self, signIn: self.replace(/\/challenge-response$/, '') } },
          result.created ? 201 : 200,
        )
      } catch (error) {
        if (error instanceof ResourceConflictError) return problem(c, 409, 'challenge-response-conflict', error.message)
        throw error
      }
    },
  )

  routes.get('/music-source-sign-ins/:id/challenge-response', zValidator('param', idParamsSchema), async (c) => {
    const response = await getConnectorChallengeResponse(
      c.get('deps'),
      c.get('user').id,
      c.req.valid('param').id,
      'music_source',
    )
    const self = new URL(c.req.url).toString()
    return c.json({ ...response, links: { self, signIn: self.replace(/\/challenge-response$/, '') } })
  })
}

function signInRepresentation(c: Context<AppEnv>, result: MusicSourceSignIn) {
  const self = new URL(`/api/music-source-sign-ins/${result.attempt.id}`, c.req.url).toString()
  return {
    ...result.attempt,
    source: result.source,
    links: { self, challengeResponse: `${self}/challenge-response` },
  }
}
