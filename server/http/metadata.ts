import { zValidator } from '@hono/zod-validator'
import { requireMergePatch } from '@server/kernel/http'
import {
  getMemberMetadataPreferences,
  getMetadataPreferences,
  listMetadataAddons,
  readMetadataSample,
  requestMetadataRefresh,
  setMemberMetadataPreferences,
  updateMetadataAddon,
  updateMetadataPreferences,
} from '@server/usecases/metadata'
import {
  METADATA_ADDON_IDS,
  METADATA_LANGUAGES,
  METADATA_REFRESH_INTERVALS,
  METADATA_SAMPLE_PROVIDERS,
} from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { viewer } from './download-streams'
import { credentialsSecret } from './storages'

const addonParams = z.object({ id: z.enum(METADATA_ADDON_IDS) })
const addonPatch = z
  .object({ enabled: z.boolean().optional(), apiKey: z.string().max(200).optional() })
  .refine((value) => Object.keys(value).length > 0)
const preferencesPatch = z
  .object({
    language: z.enum(METADATA_LANGUAGES).nullable().optional(),
    localizedArtwork: z.boolean().optional(),
    refreshInterval: z.enum(METADATA_REFRESH_INTERVALS).optional(),
  })
  .refine((value) => Object.keys(value).length > 0)

const memberPreferences = z.object({ language: z.enum(METADATA_LANGUAGES).nullable() }).strict()

/** A member's own display language for titles, over the instance's default. */
export function registerMemberMetadataRoutes(routes: Hono<AppEnv>) {
  routes.get('/me/metadata-preferences', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getMemberMetadataPreferences(c.get('deps'), viewer(c).userId))
  })
  routes.put('/me/metadata-preferences', zValidator('json', memberPreferences), async (c) =>
    c.json(await setMemberMetadataPreferences(c.get('deps'), viewer(c).userId, c.req.valid('json'))),
  )
}

/** Admin › Metadata: the optional providers, the live samples and the preferences. */
export function registerMetadataRoutes(routes: Hono<AppEnv>) {
  routes.get('/metadata/addons', async (c) => c.json({ items: await listMetadataAddons(c.get('deps')) }))

  routes.patch('/metadata/addons/:id', zValidator('param', addonParams), zValidator('json', addonPatch), async (c) => {
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    return c.json(await updateMetadataAddon(c.get('deps'), c.req.valid('param').id, c.req.valid('json')))
  })

  routes.get(
    '/metadata/samples/:provider',
    zValidator('param', z.object({ provider: z.enum(METADATA_SAMPLE_PROVIDERS) })),
    zValidator('query', z.object({ language: z.string().trim().min(2).max(16).optional() })),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const { language } = c.req.valid('query')
      return c.json(await readMetadataSample(c.get('deps'), c.req.valid('param').provider, language))
    },
  )

  routes.get('/metadata/preferences', async (c) => c.json(await getMetadataPreferences(c.get('deps'))))

  routes.patch('/metadata/preferences', zValidator('json', preferencesPatch), async (c) => {
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    return c.json(await updateMetadataPreferences(c.get('deps'), c.req.valid('json')))
  })

  routes.post('/metadata/refreshes', async (c) => {
    return c.json(await requestMetadataRefresh(c.get('deps'), credentialsSecret(c)), 202)
  })
}
