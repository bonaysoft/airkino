import { zValidator } from '@hono/zod-validator'
import { getInterfaceLanguage, setInterfaceLanguage } from '@server/usecases/account'
import { INTERFACE_LANGUAGES } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { viewer } from './download-streams'

const interfaceLanguageSchema = z.object({ language: z.enum(INTERFACE_LANGUAGES).nullable() }).strict()

/** Settings › Account preferences that follow the member to every device. */
export function registerAccountRoutes(routes: Hono<AppEnv>) {
  routes.get('/me/interface-language', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await getInterfaceLanguage(c.get('deps'), viewer(c).userId))
  })
  routes.put('/me/interface-language', zValidator('json', interfaceLanguageSchema), async (c) =>
    c.json(await setInterfaceLanguage(c.get('deps'), viewer(c).userId, c.req.valid('json'))),
  )
}
