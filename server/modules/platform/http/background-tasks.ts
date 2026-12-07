import { problem, requireAdminMiddleware } from '@server/kernel/http'
import type { Hono } from 'hono'
import { listBackgroundTasks, queueBackgroundTask } from '../usecases/background-tasks'
import type { PlatformEnv } from './env'

export function registerBackgroundTaskRoutes(routes: Hono<PlatformEnv>) {
  routes.get('/background-tasks', requireAdminMiddleware, async (c) => {
    const items = await listBackgroundTasks(c.get('deps'))
    c.header('Cache-Control', 'no-store')
    return c.json({ items })
  })

  routes.post('/background-tasks/:taskId/runs', requireAdminMiddleware, async (c) => {
    const result = await queueBackgroundTask(c.get('deps'), c.req.param('taskId'))
    switch (result.kind) {
      case 'accepted':
        c.header('Location', new URL('/api/background-tasks', c.req.url).toString())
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
  })
}
