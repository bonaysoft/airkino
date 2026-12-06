import { zValidator } from '@hono/zod-validator'
import { problem, requireAdminMiddleware } from '@server/kernel/http'
import { getNodeTask, listNodeTasks, publicDownloadError, type TaskRequests } from '@server/modules/acquisition'
import { releaseGrade } from '@server/modules/requests'
import { DOWNLOAD_TASK_GROUPS } from '@shared/download-task-groups'
import type { AdminDownloadTask } from '@shared/types/acquisition'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Deps } from '../usecases/deps'
import type { ViewsEnv } from './env'

const listQuerySchema = z.object({
  group: z.enum(DOWNLOAD_TASK_GROUPS).optional(),
  downloaderId: z.string().uuid().optional(),
  requesterId: z.string().trim().min(1).max(200).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
})

const paramsSchema = z.object({ downloadId: z.string().trim().min(1) })

/**
 * Admin › Downloads › Tasks (`/node-tasks`): every user's downloads, and one with its torrent's
 * contents, with the request each fetches for. Acquisition holds the downloads and the requests
 * the requests they fetch for, so the page is composed here (ADR 0025).
 */
export function registerNodeTaskRoutes(routes: Hono<ViewsEnv>) {
  routes.get('/node-tasks', requireAdminMiddleware, zValidator('query', listQuerySchema), async (c) => {
    const deps = c.get('deps')
    const page = await listNodeTasks(deps, taskRequests(deps), c.req.valid('query'))
    return c.json({ ...page, items: page.items.map(redacted) })
  })

  routes.get('/node-tasks/:downloadId', requireAdminMiddleware, zValidator('param', paramsSchema), async (c) => {
    const deps = c.get('deps')
    const task = await getNodeTask(deps, taskRequests(deps), c.req.valid('param').downloadId)
    if (!task) return problem(c, 404, 'not-found', 'Download not found')
    return c.json(redacted(task))
  })
}

/** What the requests tell of the requests the tasks fetch for. */
function taskRequests(deps: Deps): TaskRequests {
  return { listByDownloads: (downloadIds) => deps.requestsRepo.listByDownloads(downloadIds), releaseGrade }
}

/** A failure reason may carry a tracker or source address with a private passkey. */
function redacted<T extends AdminDownloadTask>(task: T): T {
  return { ...task, error: task.error ? publicDownloadError(task.error) : null }
}
