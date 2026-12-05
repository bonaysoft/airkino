import { zValidator } from '@hono/zod-validator'
import { BookProviderError, MusicProviderError, NovelProviderError } from '@server/usecases/ports'
import { ResourceConflictError, ResourceNotFoundError } from '@server/usecases/resource-errors'
import {
  changeSubscription,
  followSubject,
  listSubscriptions,
  markSubscriptionSeen,
  SubscriptionInvalidError,
  unfollowSubject,
} from '@server/usecases/subscriptions'
import { AUTHOR_FOLLOW_FORMATS, SUBSCRIPTION_MODES, SUBSCRIPTION_SCOPES, SUBSCRIPTION_SUBJECTS } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem } from './protocol'

const params = z.object({ subjectKey: z.string().trim().min(1).max(300) })
const listQuery = z.object({ subject: z.enum(SUBSCRIPTION_SUBJECTS).optional() }).strict()
const settings = z
  .object({
    mode: z.enum(SUBSCRIPTION_MODES).optional(),
    scope: z.enum(SUBSCRIPTION_SCOPES).optional(),
    bookFormats: z.enum(AUTHOR_FOLLOW_FORMATS).optional(),
  })
  .strict()

/**
 * The caller's follows (ADR 0022): artists, authors, series and web novels, each telling them of
 * new works or requesting them.
 */
export function registerSubscriptionRoutes(routes: Hono<AppEnv>) {
  routes.get('/subscriptions', zValidator('query', listQuery), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const items = await listSubscriptions(c.get('deps'), c.get('user').id, c.req.valid('query').subject)
    return c.json({ items })
  })

  // Follows the subject, or changes how a followed one is followed.
  routes.put(
    '/subscriptions/:subjectKey',
    zValidator('param', params),
    zValidator('json', settings.optional().default({})),
    async (c) => {
      try {
        const { subjectKey } = c.req.valid('param')
        return c.json(
          await followSubject(c.get('deps'), c.get('user').id, subjectKey, c.req.valid('json'), acceptLanguage(c)),
        )
      } catch (error) {
        return subscriptionError(c, error)
      }
    },
  )

  routes.patch('/subscriptions/:subjectKey', zValidator('param', params), zValidator('json', settings), async (c) => {
    try {
      const { subjectKey } = c.req.valid('param')
      return c.json(await changeSubscription(c.get('deps'), c.get('user').id, subjectKey, c.req.valid('json')))
    } catch (error) {
      return subscriptionError(c, error)
    }
  })

  // Unfollows: the follow's requests that have not started downloading are withdrawn.
  routes.delete('/subscriptions/:subjectKey', zValidator('param', params), async (c) => {
    try {
      await unfollowSubject(c.get('deps'), c.get('user').id, c.req.valid('param').subjectKey)
      return c.body(null, 204)
    } catch (error) {
      return subscriptionError(c, error)
    }
  })

  routes.post('/subscriptions/:subjectKey/seen', zValidator('param', params), async (c) => {
    try {
      await markSubscriptionSeen(c.get('deps'), c.get('user').id, c.req.valid('param').subjectKey)
      return c.body(null, 204)
    } catch (error) {
      return subscriptionError(c, error)
    }
  })
}

function acceptLanguage(c: Context<AppEnv>): string | undefined {
  const value = c.req.header('Accept-Language')?.split(',', 1)[0]?.split(';', 1)[0]?.trim()
  return value && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : undefined
}

function subscriptionError(c: Context<AppEnv>, error: unknown): Response {
  if (error instanceof SubscriptionInvalidError) {
    return problem(c, 422, 'subscription-invalid', 'This cannot be followed so', error.message)
  }
  if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', 'Resource not found', error.message)
  if (error instanceof ResourceConflictError) {
    return problem(c, 409, 'subscription-conflict', 'This cannot be followed now', error.message)
  }
  if ((error instanceof BookProviderError || error instanceof MusicProviderError) && error.status === 404) {
    return problem(c, 404, 'not-found', 'Resource not found', 'The followed subject was not found.')
  }
  if (error instanceof NovelProviderError) {
    if (error.status === 404) return problem(c, 404, 'not-found', 'Novel not found')
    return problem(c, 502, 'upstream-unavailable', 'The novel platform is unavailable')
  }
  throw error
}
