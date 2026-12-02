import { zValidator } from '@hono/zod-validator'
import { getNodeTask, listNodeTasks } from '@server/usecases/node-tasks'
import { DOWNLOAD_TASK_GROUPS } from '@shared/download-task-groups'
import type { AdminDownloadTask } from '@shared/types'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from './context'
import { publicDownloadError } from './downloads'
import { requireAdminMiddleware } from './middleware'
import { problem } from './protocol'

const listQuerySchema = z.object({
  group: z.enum(DOWNLOAD_TASK_GROUPS).optional(),
  downloaderId: z.string().uuid().optional(),
  requesterId: z.string().trim().min(1).max(200).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
})

const paramsSchema = z.object({ downloadId: z.string().trim().min(1) })

/** Admin › Downloads › Tasks (`/node-tasks`): every user's downloads, and one with its torrent's contents. */
export function registerNodeTaskRoutes(routes: Hono<AppEnv>) {
  routes.get('/node-tasks', requireAdminMiddleware, zValidator('query', listQuerySchema), async (c) => {
    const page = await listNodeTasks(c.get('deps'), c.req.valid('query'))
    return c.json({ ...page, items: page.items.map(redacted) })
  })

  routes.get('/node-tasks/:downloadId', requireAdminMiddleware, zValidator('param', paramsSchema), async (c) => {
    const task = await getNodeTask(c.get('deps'), c.req.valid('param').downloadId)
    if (!task) return problem(c, 404, 'not-found', 'Download not found')
    return c.json(redacted(task))
  })
}

/** A failure reason may carry a tracker or source address with a private passkey. */
function redacted<T extends AdminDownloadTask>(task: T): T {
  return { ...task, error: task.error ? publicDownloadError(task.error) : null }
}
