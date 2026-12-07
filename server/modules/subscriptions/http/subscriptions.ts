import { zValidator } from '@hono/zod-validator'
import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { pageQuery, pageResponse, pageWindow, problem, requireMergePatch } from '@server/kernel/http'
import { BookProviderError, MusicProviderError } from '@server/modules/metadata'
import {
  AUTHOR_FOLLOW_FORMATS,
  SUBSCRIPTION_MODES,
  SUBSCRIPTION_SCOPES,
  SUBSCRIPTION_SUBJECTS,
} from '@shared/types/subscriptions'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import {
  changeSubscription,
  followSubject,
  getSubscription,
  listSubscriptions,
  markSubscriptionSeen,
  SubscriptionInvalidError,
  unfollowSubject,
} from '../usecases/subscriptions'
import type { SubscriptionsEnv } from './env'

const params = z.object({ subjectKey: z.string().trim().min(1).max(300) })
const listQuery = pageQuery({ maxPageSize: 100 })
  .extend({ subject: z.enum(SUBSCRIPTION_SUBJECTS).optional() })
  .strict()
const settings = z
  .object({
    mode: z.enum(SUBSCRIPTION_MODES).optional(),
    scope: z.enum(SUBSCRIPTION_SCOPES).optional(),
    bookFormats: z.enum(AUTHOR_FOLLOW_FORMATS).optional(),
  })
  .strict()

export function registerSubscriptionRoutes(routes: Hono<SubscriptionsEnv>) {
  routes.get('/subscriptions', zValidator('query', listQuery), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const { subject, ...page } = c.req.valid('query')
    const result = await listSubscriptions(c.get('deps'), c.get('user').id, subject, pageWindow(page))
    return pageResponse(c, page, result.items, result.total)
  })

  routes.get('/subscriptions/:subjectKey', zValidator('param', params), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const follow = await getSubscription(c.get('deps'), c.get('user').id, c.req.valid('param').subjectKey)
    return follow ? c.json(follow) : problem(c, 404, 'not-found', 'Not followed')
  })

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
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    try {
      const { subjectKey } = c.req.valid('param')
      return c.json(await changeSubscription(c.get('deps'), c.get('user').id, subjectKey, c.req.valid('json')))
    } catch (error) {
      return subscriptionError(c, error)
    }
  })

  routes.delete('/subscriptions/:subjectKey', zValidator('param', params), async (c) => {
    try {
      await unfollowSubject(c.get('deps'), c.get('user').id, c.req.valid('param').subjectKey)
      return c.body(null, 204)
    } catch (error) {
      return subscriptionError(c, error)
    }
  })

  routes.put('/subscriptions/:subjectKey/seen-marker', zValidator('param', params), async (c) => {
    try {
      await markSubscriptionSeen(c.get('deps'), c.get('user').id, c.req.valid('param').subjectKey)
      return c.body(null, 204)
    } catch (error) {
      return subscriptionError(c, error)
    }
  })
}

function acceptLanguage(c: Context<SubscriptionsEnv>): string | undefined {
  const value = c.req.header('Accept-Language')?.split(',', 1)[0]?.split(';', 1)[0]?.trim()
  return value && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : undefined
}

function subscriptionError(c: Context<SubscriptionsEnv>, error: unknown): Response {
  if (error instanceof SubscriptionInvalidError) {
    return problem(c, 422, 'subscription-invalid', 'This cannot be followed so', error.message)
  }
  if (error instanceof ResourceNotFoundError) return problem(c, 404, 'not-found', 'Resource not found', error.message)
  if (error instanceof ResourceConflictError) {
    return problem(c, 409, 'subscription-conflict', 'This cannot be followed now', error.message)
  }
  if (error instanceof BookProviderError || error instanceof MusicProviderError) {
    if (error.status === 404) {
      return problem(c, 404, 'not-found', 'Resource not found', 'The followed subject was not found.')
    }
    return problem(
      c,
      502,
      'upstream-unavailable',
      'The metadata service is unavailable',
      'Could not read details right now; try again shortly.',
    )
  }
  throw error
}
