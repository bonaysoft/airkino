import { zValidator } from '@hono/zod-validator'
import { INTERFACE_LANGUAGES } from '@shared/types/identity'
import { Hono } from 'hono'
import { z } from 'zod'
import { getInterfaceLanguage, setInterfaceLanguage } from '../usecases/account'
import type { IdentityEnv } from './env'

const interfaceLanguageSchema = z.object({ language: z.enum(INTERFACE_LANGUAGES).nullable() }).strict()

export const accountRoutes = new Hono<IdentityEnv>()

accountRoutes.get('/account/interface-language', async (c) => {
  c.header('Cache-Control', 'private, no-store')
  return c.json(await getInterfaceLanguage(c.get('deps'), c.get('principal').userId))
})

accountRoutes.put('/account/interface-language', zValidator('json', interfaceLanguageSchema), async (c) =>
  c.json(await setInterfaceLanguage(c.get('deps'), c.get('principal').userId, c.req.valid('json'))),
)
