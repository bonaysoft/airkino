import { zValidator } from '@hono/zod-validator'
import { getCollection, getTmdbCollection, listCollections } from '@server/usecases/collections'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'

const languageQuerySchema = z.object({ language: z.string().trim().min(2).optional() }).strict()
const collectionParamsSchema = z.object({ collectionId: z.string().trim().min(1).max(200) })
const tmdbCollectionParamsSchema = z.object({ tmdbCollectionId: z.coerce.number().int().positive() })

/** Collections (Jellyfin BoxSets): TMDB film series, smart collections, and ones made in a client. */
export function registerCollectionRoutes(routes: Hono<AppEnv>) {
  routes.get('/collections', async (c) => {
    c.header('Cache-Control', 'private, no-store')
    return c.json(await listCollections(c.get('deps')))
  })

  routes.get(
    '/collections/tmdb/:tmdbCollectionId',
    zValidator('param', tmdbCollectionParamsSchema),
    zValidator('query', languageQuerySchema),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const { tmdbCollectionId } = c.req.valid('param')
      return c.json(await getTmdbCollection(c.get('deps'), tmdbCollectionId, c.req.valid('query').language))
    },
  )

  routes.get(
    '/collections/:collectionId',
    zValidator('param', collectionParamsSchema),
    zValidator('query', languageQuerySchema),
    async (c) => {
      c.header('Cache-Control', 'private, no-store')
      const { collectionId } = c.req.valid('param')
      return c.json(await getCollection(c.get('deps'), collectionId, c.req.valid('query').language))
    },
  )
}
