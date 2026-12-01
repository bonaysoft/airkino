import { zValidator } from '@hono/zod-validator'
import { createAppPassword, deleteAppPassword, listAppPasswords } from '@server/usecases/app-passwords'
import type { AppPasswordRecord } from '@server/usecases/ports'
import type { AppPassword } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { problem } from './protocol'

const createSchema = z.object({ name: z.string().trim().min(1).max(100) }).strict()
const paramsSchema = z.object({ appPasswordId: z.string().uuid() })

export function registerAppPasswordRoutes(routes: Hono<AppEnv>) {
  routes.get('/app-passwords', async (c) => {
    const items = await listAppPasswords(c.get('deps'), c.get('user').id)
    return c.json({ items: items.map(representation) })
  })

  routes.post('/app-passwords', zValidator('json', createSchema), async (c) => {
    const { record, password } = await createAppPassword(c.get('deps'), c.get('user').id, c.req.valid('json').name)
    c.header('Location', `/api/app-passwords/${record.id}`)
    return c.json({ ...representation(record), password }, 201)
  })

  routes.delete('/app-passwords/:appPasswordId', zValidator('param', paramsSchema), async (c) => {
    const deleted = await deleteAppPassword(c.get('deps'), c.get('user').id, c.req.valid('param').appPasswordId)
    if (!deleted) return problem(c, 404, 'not-found', 'App password not found')
    return c.body(null, 204)
  })
}

function representation(record: AppPasswordRecord): AppPassword {
  return {
    id: record.id,
    name: record.name,
    lastUsedAt: record.lastUsedAt === null ? null : new Date(record.lastUsedAt).toISOString(),
    createdAt: new Date(record.createdAt).toISOString(),
  }
}
