import { listBackgroundTasks, queueBackgroundTask } from '@server/usecases/background-tasks'
import type { Hono } from 'hono'
import type { AppEnv } from './context'
import { requireAdminMiddleware } from './middleware'
import { problem } from './protocol'

export function registerBackgroundTaskRoutes(routes: Hono<AppEnv>) {
  routes.get('/background-tasks', requireAdminMiddleware, async (c) => {
    const items = await listBackgroundTasks(c.get('deps').backgroundTasksRepo)
    c.header('Cache-Control', 'no-store')
    return c.json({ items })
  })

  routes.post('/background-tasks/:taskId/runs', requireAdminMiddleware, async (c) => {
    const { backgroundTasksRepo, backgroundTaskQueue } = c.get('deps')
    const result = await queueBackgroundTask(backgroundTasksRepo, backgroundTaskQueue, c.req.param('taskId'))
    switch (result.kind) {
      case 'accepted':
        return c.json(result.run, 202)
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
