import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { listSignInBackdrops } from '../usecases/sign-in-backdrops'
import type { ViewsEnv } from './env'

const backdropsQuery = z.object({ language: z.string().trim().min(2).max(35).optional() }).strict()

export const signInBackdropRoutes = new Hono<ViewsEnv>()

signInBackdropRoutes.get('/auth/backdrops', zValidator('query', backdropsQuery), async (c) => {
  const items = await listSignInBackdrops(c.get('deps'), c.req.valid('query').language)
  c.header('Cache-Control', items.length ? 'public, max-age=3600' : 'no-store')
  return c.json({ items })
})
