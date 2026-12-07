import { zValidator } from '@hono/zod-validator'
import { pageQuery, pageResponse, pageWindow } from '@server/kernel/http'
import type { Hono } from 'hono'
import { z } from 'zod'
import { getCollection, getTmdbCollection, listCollections } from '../usecases/collections'
import type { ShelfEnv } from './env'

const languageQuerySchema = z.object({ language: z.string().trim().min(2).optional() }).strict()
const collectionParamsSchema = z.object({ collectionId: z.string().trim().min(1).max(200) })
const collectionsPageQuery = pageQuery({ maxPageSize: 100 })
const tmdbCollectionParamsSchema = z.object({ tmdbCollectionId: z.coerce.number().int().positive() })

export function registerCollectionRoutes(routes: Hono<ShelfEnv>) {
  routes.get('/collections', zValidator('query', collectionsPageQuery), async (c) => {
    c.header('Cache-Control', 'private, no-store')
    const page = c.req.valid('query')
    const result = await listCollections(c.get('deps'), pageWindow(page))
    return pageResponse(c, page, result.items, result.total)
  })

  routes.get(
    '/tmdb-collections/:tmdbCollectionId',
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
