import { zValidator } from '@hono/zod-validator'
import { problem, requireMergePatch } from '@server/kernel/http'
import {
  addImportList,
  deleteImportList,
  ImportListUrlError,
  listImportLists,
  requestImportListSync,
  updateImportList,
} from '@server/usecases/import-lists'
import { IMPORT_LIST_FREQUENCIES, IMPORT_POLICIES } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { idParamsSchema } from './schemas'

const createSchema = z.object({
  url: z.string().trim().min(1).max(500),
  frequency: z.enum(IMPORT_LIST_FREQUENCIES).default('daily'),
  policy: z.enum(IMPORT_POLICIES).default('save'),
})

const patchSchema = z
  .object({ frequency: z.enum(IMPORT_LIST_FREQUENCIES).optional(), policy: z.enum(IMPORT_POLICIES).optional() })
  .strict()
  .refine((value) => value.frequency !== undefined || value.policy !== undefined)

/** Settings › Imports › List links: public lists the member follows. */
export function registerImportListRoutes(routes: Hono<AppEnv>) {
  routes.get('/import-lists', async (c) => {
    return c.json({ items: await listImportLists(c.get('deps'), c.get('user').id) })
  })

  routes.post('/import-lists', zValidator('json', createSchema), async (c) => {
    try {
      const item = await addImportList(c.get('deps'), c.get('user').id, c.req.valid('json'))
      c.header('Location', `/api/import-lists/${item.id}`)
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

  routes.post('/import-lists/:id/syncs', zValidator('param', idParamsSchema), async (c) => {
    return c.json(await requestImportListSync(c.get('deps'), c.get('user').id, c.req.valid('param').id), 202)
  })
}
