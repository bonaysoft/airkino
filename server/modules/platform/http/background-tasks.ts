import { boundedCollection, problem, type RequestEnv, requireAdminMiddleware } from '@server/kernel/http'
import type { Context, Hono } from 'hono'
import {
  getBackgroundTaskRun,
  listBackgroundTasks,
  type QueuedBackgroundTask,
  queueBackgroundTask,
} from '../usecases/background-tasks'
import type { PlatformEnv } from './env'

export function registerBackgroundTaskRoutes(routes: Hono<PlatformEnv>) {
  routes.get('/background-tasks', requireAdminMiddleware, async (c) => {
    const items = await listBackgroundTasks(c.get('deps'))
    c.header('Cache-Control', 'no-store')
    return c.json(boundedCollection(items))
  })

  routes.get('/background-tasks/:taskId/runs/:runId', requireAdminMiddleware, async (c) => {
    const run = await getBackgroundTaskRun(c.get('deps'), c.req.param('taskId'), c.req.param('runId'))
    if (!run) return problem(c, 404, 'not-found', 'Background task run not found')
    c.header('Cache-Control', 'no-store')
    return c.json(run)
  })

  routes.post('/background-tasks/:taskId/runs', requireAdminMiddleware, async (c) =>
    backgroundTaskRunCreated(c, c.req.param('taskId'), await queueBackgroundTask(c.get('deps'), c.req.param('taskId'))),
  )
}

export function backgroundTaskRunCreated<E extends RequestEnv>(
  c: Context<E>,
  taskId: string,
  result: QueuedBackgroundTask,
) {
  switch (result.kind) {
    case 'accepted':
      c.header('Location', backgroundTaskRunHref(c.req.url, taskId, result.run.id))
      return c.json(result.run, 201)
    case 'missing':
      return problem(c, 404, 'not-found', 'Background task not found')
    case 'automatic':
      return problem(c, 409, 'background-task-automatic', 'This background task runs automatically')
    case 'busy':
      return problem(c, 409, 'background-task-busy', 'The background task is already queued or running')
    case 'unavailable':
      return problem(c, 503, 'background-task-unavailable', 'The background task could not be queued')
  }
}

export function backgroundTaskRunHref(base: string, taskId: string, runId: string) {
  return new URL(`/api/background-tasks/${encodeURIComponent(taskId)}/runs/${runId}`, base).toString()
}
