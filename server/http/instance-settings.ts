import { zValidator } from '@hono/zod-validator'
import type { RuntimeSettings } from '@server/env'
import { orderedDownloaders } from '@server/usecases/download-routing'
import {
  InvalidInstanceSettingError,
  MAX_PAUSE_LIMIT_MINUTES,
  MAX_STREMIO_LIVE_STREAM_LIMIT,
  readSettings,
  SiteOriginFromEnvironmentError,
  updateInstanceSettings,
} from '@server/usecases/instance-settings'
import type { InstanceSettings } from '@shared/types'
import type { Context, Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { requireAdminMiddleware } from './middleware'
import { problem, requireMergePatch } from './protocol'

const patchSchema = z
  .object({
    siteOrigin: z.string().trim().min(1).max(500).optional(),
    mailFrom: z.string().trim().max(320).nullable().optional(),
    trakt: z
      .object({ clientId: z.string().trim().min(1).max(200), clientSecret: z.string().trim().max(200).optional() })
      .strict()
      .nullable()
      .optional(),
    musicAutoTagging: z.boolean().optional(),
    stremioLiveStreamLimit: z.number().int().min(1).max(MAX_STREMIO_LIVE_STREAM_LIMIT).optional(),
    downloaderOrder: z.array(z.string().uuid()).max(100).optional(),
    pauseLimitMinutes: z.number().int().min(1).max(MAX_PAUSE_LIMIT_MINUTES).optional(),
  })
  .strict()

/**
 * Admin › Instance: the site origin, mail sender, Trakt app, music tagging, Stremio limit,
 * downloader order and pause limit.
 */
export function registerInstanceSettingsRoutes(routes: Hono<AppEnv>) {
  routes.get('/instance-settings', requireAdminMiddleware, async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await view(c, c.env.PUBLIC_APP_ORIGIN, c.env.settings))
  })

  routes.patch('/instance-settings', requireAdminMiddleware, zValidator('json', patchSchema), async (c) => {
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    const deps = c.get('deps')
    try {
      await updateInstanceSettings(
        deps,
        { connectorCredentialsSecret: c.env.connectorCredentialsSecret, siteOriginSource: c.env.siteOriginSource },
        c.req.valid('json'),
        Date.now(),
      )
    } catch (error) {
      if (error instanceof SiteOriginFromEnvironmentError) {
        return problem(c, 409, 'site-origin-from-environment', 'PUBLIC_APP_ORIGIN sets the site origin', error.message)
      }
      if (error instanceof InvalidInstanceSettingError) {
        return problem(c, 422, 'invalid-instance-setting', `The ${error.field} setting is not valid`, error.message)
      }
      throw error
    }
    const saved = await readSettings(deps, c.env.connectorCredentialsSecret)
    const origin = c.env.siteOriginSource === 'environment' ? c.env.PUBLIC_APP_ORIGIN : saved.siteOrigin
    c.header('Cache-Control', 'private, no-store')
    return c.json(await view(c, origin, saved.settings))
  })
}

async function view(
  c: Context<AppEnv>,
  origin: string | undefined,
  settings: RuntimeSettings,
): Promise<InstanceSettings> {
  const downloaders = await orderedDownloaders(c.get('deps'), settings.downloaderOrder)
  return {
    site: {
      origin: origin ?? null,
      source: origin ? (c.env.siteOriginSource === 'environment' ? 'environment' : 'setting') : null,
    },
    mail: { available: Boolean(c.env.EMAIL), from: settings.mailFrom },
    trakt: { clientId: settings.trakt?.clientId ?? null, configured: Boolean(settings.trakt) },
    musicAutoTagging: settings.musicAutoTagging,
    stremioLiveStreamLimit: settings.stremioLiveStreamLimit,
    downloaderOrder: downloaders.map((downloader) => downloader.id),
    pauseLimitMinutes: settings.pauseLimitMinutes,
  }
}
