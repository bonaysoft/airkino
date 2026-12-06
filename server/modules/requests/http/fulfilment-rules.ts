import { zValidator } from '@hono/zod-validator'
import { problem } from '@server/kernel/http'
import { IndexerNotConfiguredError, IndexerSearchError } from '@server/modules/acquisition'
import { type FulfilmentRules, fulfilmentRulesSchema } from '@shared/fulfilment-rules'
import type { Hono } from 'hono'
import { z } from 'zod'
import { getFulfilmentRules, previewCandidates, saveFulfilmentRules } from '../usecases/request-fulfilment'
import { updateRequestPolicy } from '../usecases/request-policy'
import type { RequestsEnv } from './env'

const previewQuerySchema = z.object({ kind: z.enum(['video', 'music', 'book']) }).strict()
const policyParamsSchema = z.object({ userId: z.string().trim().min(1).max(200) })
const policySchema = z.object({ autoApprove: z.boolean() }).strict()

export function registerFulfilmentRoutes(routes: Hono<RequestsEnv>) {
  routes.get('/fulfilment-rules', async (c) => c.json(await getFulfilmentRules(c.get('deps'))))

  routes.put('/fulfilment-rules', zValidator('json', fulfilmentRulesSchema), async (c) => {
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

  // A member's approval policy (G13). Users → member details puts a switch on it (R8).
  routes.put(
    '/request-policies/:userId',
    zValidator('param', policyParamsSchema),
    zValidator('json', policySchema),
    async (c) => {
      const { userId } = c.req.valid('param')
      const { autoApprove } = await updateRequestPolicy(c.get('deps'), userId, c.req.valid('json'), Date.now())
      return c.json({ userId, autoApprove })
    },
  )
}
