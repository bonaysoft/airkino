import { zValidator } from '@hono/zod-validator'
import { idParamsSchema, pageQuery, pageResponse, pageWindow, problem, requireMergePatch } from '@server/kernel/http'
import { IMPORT_LIST_FREQUENCIES, IMPORT_POLICIES } from '@shared/types/subscriptions'
import type { Hono } from 'hono'
import { z } from 'zod'
import {
  addImportList,
  deleteImportList,
  getImportList,
  getImportListSync,
  ImportListUrlError,
  listImportLists,
  requestImportListSync,
  updateImportList,
} from '../usecases/import-lists'
import type { SubscriptionsEnv } from './env'

const createSchema = z.object({
  url: z.string().trim().min(1).max(500),
  frequency: z.enum(IMPORT_LIST_FREQUENCIES).default('daily'),
  policy: z.enum(IMPORT_POLICIES).default('save'),
})

const importListsPageQuery = pageQuery({ maxPageSize: 100 })

const patchSchema = z
  .object({ frequency: z.enum(IMPORT_LIST_FREQUENCIES).optional(), policy: z.enum(IMPORT_POLICIES).optional() })
  .strict()
  .refine((value) => value.frequency !== undefined || value.policy !== undefined)

const syncParamsSchema = idParamsSchema.extend({ syncId: z.string().trim().min(1) })

export function registerImportListRoutes(routes: Hono<SubscriptionsEnv>) {
  routes.get('/import-lists', zValidator('query', importListsPageQuery), async (c) => {
    const page = c.req.valid('query')
    const result = await listImportLists(c.get('deps'), c.get('user').id, pageWindow(page))
    return pageResponse(c, page, result.items, result.total)
  })

  routes.post('/import-lists', zValidator('json', createSchema), async (c) => {
    try {
      const item = await addImportList(c.get('deps'), c.get('user').id, c.req.valid('json'))
      c.header('Location', new URL(`/api/import-lists/${item.id}`, c.req.url).toString())
      return c.json(item, 201)
    } catch (error) {
      if (error instanceof ImportListUrlError) {
        return error.reason === 'imdb'
          ? problem(c, 422, 'import-list-imdb', 'IMDb lists are imported through MDBList', error.message)
          : problem(c, 422, 'validation-error', error.message)
      }
      throw error
    }
  })

  routes.patch('/import-lists/:id', zValidator('param', idParamsSchema), zValidator('json', patchSchema), async (c) => {
    const unsupported = requireMergePatch(c)
    if (unsupported) return unsupported
    return c.json(await updateImportList(c.get('deps'), c.get('user').id, c.req.valid('param').id, c.req.valid('json')))
  })

  routes.delete('/import-lists/:id', zValidator('param', idParamsSchema), async (c) => {
    await deleteImportList(c.get('deps'), c.get('user').id, c.req.valid('param').id)
    return c.body(null, 204)
  })

  routes.get('/import-lists/:id', zValidator('param', idParamsSchema), async (c) => {
    return c.json(await getImportList(c.get('deps'), c.get('user').id, c.req.valid('param').id))
  })

  routes.post('/import-lists/:id/syncs', zValidator('param', idParamsSchema), async (c) => {
    const { id } = c.req.valid('param')
    const { sync, created } = await requestImportListSync(c.get('deps'), c.get('user').id, id)
    c.header('Location', new URL(`/api/import-lists/${id}/syncs/${sync.id}`, c.req.url).toString())
    return created ? c.json(sync, 201) : c.body(null, 303)
  })

  routes.get('/import-lists/:id/syncs/:syncId', zValidator('param', syncParamsSchema), async (c) => {
    const { id, syncId } = c.req.valid('param')
    const sync = await getImportListSync(c.get('deps'), c.get('user').id, id, syncId)
    if (!sync) return problem(c, 404, 'not-found', 'List sync not found')
    c.header('Cache-Control', 'private, no-store')
    return c.json(sync)
  })
}
