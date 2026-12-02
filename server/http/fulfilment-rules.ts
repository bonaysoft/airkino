import { zValidator } from '@hono/zod-validator'
import { IndexerNotConfiguredError, IndexerSearchError } from '@server/usecases/ports'
import { getFulfilmentRules, previewCandidates, saveFulfilmentRules } from '@server/usecases/request-fulfilment'
import {
  AUDIO_PREFERENCES,
  AUDIOBOOK_FORMATS,
  EBOOK_FORMATS,
  type FulfilmentRules,
  MUSIC_FORMATS,
  RETRY_INTERVALS,
  SUBTITLE_PREFERENCES,
  VIDEO_TIERS,
} from '@shared/fulfilment-rules'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem } from './protocol'

const tiers = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .tuple([z.enum(values)], z.enum(values).nullable())
    .refine((list) => list.length <= values.length, 'Too many entries.')
    .refine((list) => {
      const present = list.filter(Boolean)
      return new Set(present).size === present.length
    }, 'Each entry may appear once.')

const rulesSchema = z
  .object({
    video: z
      .object({
        tiers: tiers(VIDEO_TIERS),
        preferBrowserPlayable: z.boolean(),
        minSeeders: z.number().int().min(0).max(1000),
        maxSizeGb: z.number().positive().max(1000).nullable(),
        audio: z.enum(AUDIO_PREFERENCES),
        subtitles: z.enum(SUBTITLE_PREFERENCES),
        excludedWords: z.array(z.string().trim().min(1).max(40)).max(30),
        upgrade: z.boolean(),
        upgradeCeiling: z.enum(VIDEO_TIERS),
        retryEvery: z.enum(RETRY_INTERVALS),
      })
      .strict(),
    music: z.object({ formats: tiers(MUSIC_FORMATS), minSeeders: z.number().int().min(0).max(1000) }).strict(),
    book: z.object({ ebookFormats: tiers(EBOOK_FORMATS), audiobookFormat: z.enum(AUDIOBOOK_FORMATS) }).strict(),
  })
  .strict()

const previewQuerySchema = z.object({ kind: z.enum(['video', 'music', 'book']) }).strict()
const neverGetParamsSchema = z.object({ mediaKey: z.string().trim().min(1).max(300) })
const neverGetSchema = z
  .object({ title: z.string().trim().min(1).max(300), note: z.string().trim().max(200).nullable().optional() })
  .strict()
const policyParamsSchema = z.object({ userId: z.string().trim().min(1).max(200) })
const policySchema = z.object({ autoApprove: z.boolean() }).strict()

export function registerFulfilmentRoutes(routes: Hono<AppEnv>) {
  routes.get('/fulfilment-rules', async (c) => c.json(await getFulfilmentRules(c.get('deps'))))

  routes.put('/fulfilment-rules', zValidator('json', rulesSchema), async (c) => {
    return c.json(await saveFulfilmentRules(c.get('deps'), c.req.valid('json') as FulfilmentRules))
  })

  // The releases a rules preview is computed against: the newest request of the kind, or a
  // well-known film for video. The page applies the rules to them as they are edited.
  routes.get('/fulfilment-rules/preview', zValidator('query', previewQuerySchema), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    try {
      return c.json(await previewCandidates(c.get('deps'), c.req.valid('query').kind))
    } catch (error) {
      if (error instanceof IndexerNotConfiguredError) {
        return problem(c, 409, 'indexer-not-configured', 'No indexer is enabled', error.message)
      }
      if (error instanceof IndexerSearchError) {
        return problem(c, 502, 'indexer-search-failed', 'The indexers could not be searched', error.message)
      }
      throw error
    }
  })

  routes.get('/never-get', async (c) => {
    const items = (await c.get('deps').neverGetRepo?.list()) ?? []
    return c.json({ items: items.map((item) => ({ ...item, createdAt: new Date(item.createdAt).toISOString() })) })
  })

  routes.put(
    '/never-get/:mediaKey',
    zValidator('param', neverGetParamsSchema),
    zValidator('json', neverGetSchema),
    async (c) => {
      const repo = c.get('deps').neverGetRepo
      if (!repo) return problem(c, 503, 'unavailable', 'Never get is not configured')
      const body = c.req.valid('json')
      const entry = await repo.put({
        mediaKey: c.req.valid('param').mediaKey,
        title: body.title,
        note: body.note ?? null,
        createdAt: Date.now(),
      })
      return c.json({ ...entry, createdAt: new Date(entry.createdAt).toISOString() })
    },
  )

  routes.delete('/never-get/:mediaKey', zValidator('param', neverGetParamsSchema), async (c) => {
    const deleted = await c.get('deps').neverGetRepo?.delete(c.req.valid('param').mediaKey)
    if (!deleted) return problem(c, 404, 'not-found', 'Resource not found')
    return c.body(null, 204)
  })

  // A member's approval policy (G13). Users → member details puts a switch on it (R8).
  routes.put(
    '/request-policies/:userId',
    zValidator('param', policyParamsSchema),
    zValidator('json', policySchema),
    async (c) => {
      const repo = c.get('deps').requestPoliciesRepo
      if (!repo) return problem(c, 503, 'unavailable', 'Request policies are not configured')
      const { userId } = c.req.valid('param')
      await repo.set(userId, c.req.valid('json').autoApprove, Date.now())
      return c.json({ userId, autoApprove: await repo.autoApproves(userId) })
    },
  )
}
