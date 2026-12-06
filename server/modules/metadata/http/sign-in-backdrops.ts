import { zValidator } from '@hono/zod-validator'
import { Hono } from 'hono'
import { z } from 'zod'
import { listSignInBackdrops } from '../usecases/sign-in-backdrops'
import type { MetadataEnv } from './env'

const backdropsQuery = z.object({ language: z.string().trim().min(2).max(35).optional() }).strict()

/** What the sign-in screen shows behind the form, read before anyone has signed in. */
export const signInBackdropRoutes = new Hono<MetadataEnv>()

// Public: the sign-in screen asks before anyone has signed in. Only TMDB's public art, never library content.
signInBackdropRoutes.get('/auth/backdrops', zValidator('query', backdropsQuery), async (c) => {
  const items = await listSignInBackdrops(c.get('deps'), c.req.valid('query').language)
  c.header('Cache-Control', items.length ? 'public, max-age=3600' : 'no-store')
  return c.json({ items })
})
