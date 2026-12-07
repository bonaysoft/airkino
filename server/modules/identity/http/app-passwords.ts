import { zValidator } from '@hono/zod-validator'
import { pageQuery, pageResponse, pageWindow, problem } from '@server/kernel/http'
import type { AppPassword } from '@shared/types/identity'
import { Hono } from 'hono'
import { z } from 'zod'
import type { AppPasswordRecord } from '../ports'
import { createAppPassword, deleteAppPassword, getAppPassword, listAppPasswords } from '../usecases/app-passwords'
import type { IdentityEnv } from './env'

const createSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict()
const paramsSchema = z.object({ appPasswordId: z.string().uuid() })

export const appPasswordRoutes = new Hono<IdentityEnv>()

appPasswordRoutes.get('/app-passwords', zValidator('query', pageQuery({ maxPageSize: 100 })), async (c) => {
  const page = c.req.valid('query')
  const result = await listAppPasswords(c.get('deps'), c.get('user').id, pageWindow(page))
  return pageResponse(c, page, result.items.map(representation), result.total)
})

appPasswordRoutes.post('/app-passwords', zValidator('json', createSchema), async (c) => {
  const { record, password } = await createAppPassword(c.get('deps'), c.get('user').id, c.req.valid('json').name)
  c.header('Location', new URL(`/api/app-passwords/${record.id}`, c.req.url).toString())
  return c.json({ ...representation(record), password }, 201)
})

appPasswordRoutes.get('/app-passwords/:appPasswordId', zValidator('param', paramsSchema), async (c) => {
  const { appPasswordId } = c.req.valid('param')
  const record = await getAppPassword(c.get('deps'), c.get('user').id, appPasswordId)
  if (!record) return problem(c, 404, 'not-found', 'App password not found')
  return c.json(representation(record))
})

appPasswordRoutes.delete('/app-passwords/:appPasswordId', zValidator('param', paramsSchema), async (c) => {
  const deleted = await deleteAppPassword(c.get('deps'), c.get('user').id, c.req.valid('param').appPasswordId)
  if (!deleted) return problem(c, 404, 'not-found', 'App password not found')
  return c.body(null, 204)
})

function representation(record: AppPasswordRecord): AppPassword {
  return {
    id: record.id,
    name: record.name,
    lastUsedAt: record.lastUsedAt === null ? null : new Date(record.lastUsedAt).toISOString(),
    createdAt: new Date(record.createdAt).toISOString(),
  }
}
