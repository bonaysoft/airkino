import { zValidator } from '@hono/zod-validator'
import { problem, requireMergePatch } from '@server/kernel/http'
import {
  createNotificationChannel,
  deleteMemberNotifications,
  deleteNotificationChannel,
  getMemberNotifications,
  getNotificationRoutes,
  listNotificationChannels,
  NotificationConfigError,
  revealMemberWebhookSecret,
  revealNotificationWebhookSecret,
  setMemberNotifications,
  setNotificationRoute,
  testMemberNotifications,
  testNotificationChannel,
  updateNotificationChannel,
} from '@server/usecases/notifications'
import {
  MEMBER_NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNEL_KINDS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_LANGUAGES,
} from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { viewer } from './download-streams'

const field = z.string().trim().max(2000).optional()
const config = z
  .object({
    botToken: field,
    chatId: field,
    serverUrl: field,
    deviceKey: field,
    url: field,
    email: field,
    topic: field,
    token: field,
    secret: field,
  })
  .strict()

const channelInput = z
  .object({
    kind: z.enum(NOTIFICATION_CHANNEL_KINDS),
    label: z.string().trim().min(1).max(80),
    config,
    language: z.enum(NOTIFICATION_LANGUAGES),
  })
  .strict()

const channelPatch = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    config: config.optional(),
    language: z.enum(NOTIFICATION_LANGUAGES).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)

const memberInput = z
  .object({
    kind: z.enum(NOTIFICATION_CHANNEL_KINDS),
    config,
    language: z.enum(NOTIFICATION_LANGUAGES),
    events: z.array(z.enum(MEMBER_NOTIFICATION_EVENTS)).max(MEMBER_NOTIFICATION_EVENTS.length),
  })
  .strict()

const channelParams = z.object({ channelId: z.string().min(1).max(64) })
const routeParams = z.object({ event: z.enum(NOTIFICATION_EVENTS), target: z.string().min(1).max(64) })

function invalidConfig(c: Context<AppEnv>, error: unknown) {
  if (error instanceof NotificationConfigError) {
    return problem(c, 400, 'invalid-notification-channel', 'The channel settings are incomplete', error.message)
  }
  throw error
}

/** Admin › Notifications: the channels, sending a test, and the event × channel matrix. */
export function registerNotificationRoutes(routes: Hono<AppEnv>) {
  routes.get('/notifications/channels', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json({ items: await listNotificationChannels(c.get('deps')) })
  })

  routes.post('/notifications/channels', zValidator('json', channelInput), async (c) => {
    try {
      const channel = await createNotificationChannel(c.get('deps'), c.req.valid('json'))
      c.header('Location', `/api/notifications/channels/${channel.id}`)
      return c.json(channel, 201)
    } catch (error) {
      return invalidConfig(c, error)
    }
  })

  routes.patch(
    '/notifications/channels/:channelId',
    zValidator('param', channelParams),
    zValidator('json', channelPatch),
    async (c) => {
      const unsupported = requireMergePatch(c)
      if (unsupported) return unsupported
      try {
        return c.json(
          await updateNotificationChannel(c.get('deps'), c.req.valid('param').channelId, c.req.valid('json')),
        )
      } catch (error) {
        return invalidConfig(c, error)
      }
    },
  )

  routes.delete('/notifications/channels/:channelId', zValidator('param', channelParams), async (c) => {
    await deleteNotificationChannel(c.get('deps'), c.req.valid('param').channelId)
    return c.body(null, 204)
  })

  routes.post('/notifications/channels/:channelId/tests', zValidator('param', channelParams), async (c) =>
    c.json(await testNotificationChannel(c.get('deps'), c.req.valid('param').channelId)),
  )

  routes.get('/notifications/channels/:channelId/webhook-secret', zValidator('param', channelParams), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await revealNotificationWebhookSecret(c.get('deps'), c.req.valid('param').channelId))
  })

  routes.get('/notifications/routes', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getNotificationRoutes(c.get('deps')))
  })

  routes.put(
    '/notifications/routes/:event/:target',
    zValidator('param', routeParams),
    zValidator('json', z.object({ enabled: z.boolean() }).strict()),
    async (c) => {
      const { event, target } = c.req.valid('param')
      return c.json(await setNotificationRoute(c.get('deps'), event, target, c.req.valid('json').enabled))
    },
  )
}

/** Settings › Notifications: the member's own channel and the events they want on it. */
export function registerMemberNotificationRoutes(routes: Hono<AppEnv>) {
  routes.get('/me/notification-channel', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getMemberNotifications(c.get('deps'), viewer(c).userId))
  })

  routes.put('/me/notification-channel', zValidator('json', memberInput), async (c) => {
    try {
      return c.json(await setMemberNotifications(c.get('deps'), viewer(c).userId, c.req.valid('json')))
    } catch (error) {
      return invalidConfig(c, error)
    }
  })

  routes.delete('/me/notification-channel', async (c) => {
    await deleteMemberNotifications(c.get('deps'), viewer(c).userId)
    return c.body(null, 204)
  })

  routes.post('/me/notification-channel/tests', async (c) =>
    c.json(await testMemberNotifications(c.get('deps'), viewer(c).userId)),
  )

  routes.get('/me/notification-channel/webhook-secret', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await revealMemberWebhookSecret(c.get('deps'), viewer(c).userId))
  })
}
