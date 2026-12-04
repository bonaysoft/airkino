import { continueTrace } from '@server/observability/trace'
import type { BackgroundTaskRun } from '@shared/background-tasks'
import { expect, it, vi } from 'vitest'
import { listBackgroundTasks, queueBackgroundTask, runCronTasks, runManualTask } from './background-tasks'
import type { BackgroundTasksRepo } from './ports'

function repository() {
  return {
    list: vi.fn<BackgroundTasksRepo['list']>().mockResolvedValue([]),
    claim: vi.fn<BackgroundTasksRepo['claim']>().mockResolvedValue(true),
    start: vi.fn<BackgroundTasksRepo['start']>().mockResolvedValue(true),
    finish: vi.fn<BackgroundTasksRepo['finish']>().mockResolvedValue(undefined),
  }
}

it('lists both schedules for a shared task and marks an abandoned run interrupted', async () => {
  const repo = repository()
  const now = Date.UTC(2026, 11, 4, 7, 10)
  const run: BackgroundTaskRun = {
    id: 'run',
    status: 'running',
    trigger: 'scheduled',
    queuedAt: now - 31 * 60_000,
    startedAt: now - 30 * 60_000,
    finishedAt: null,
    failure: null,
  }
  repo.list.mockResolvedValue([{ taskId: 'rebuild-collections', ...run }])
  const tasks = await listBackgroundTasks(repo, now)
  expect(tasks).toHaveLength(23)
  expect(tasks.find(({ id }) => id === 'rebuild-collections')).toEqual({
    id: 'rebuild-collections',
    schedules: [
      { intervalMinutes: 30, nextAt: Date.UTC(2026, 11, 4, 7, 30) },
      { intervalMinutes: 360, nextAt: Date.UTC(2026, 11, 4, 12) },
    ],
    run: { ...run, status: 'failed', failure: 'interrupted' },
  })
  expect((await listBackgroundTasks(repo, now - 1)).find(({ id }) => id === 'rebuild-collections')?.run).toEqual(run)
})

it('queues known tasks once and records a dispatch failure', async () => {
  const repo = repository()
  const queue = { enqueue: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('unavailable')) }
  expect(await queueBackgroundTask(repo, queue, 'missing')).toEqual({ kind: 'missing' })
  repo.claim.mockResolvedValueOnce(false)
  expect(await queueBackgroundTask(repo, queue, 'probe-indexers')).toEqual({ kind: 'busy' })
  expect(queue.enqueue).not.toHaveBeenCalled()
  expect(await queueBackgroundTask(repo, queue, 'probe-indexers')).toMatchObject({
    kind: 'accepted',
    run: { status: 'queued', trigger: 'manual' },
  })
  expect(await queueBackgroundTask(repo, queue, 'probe-indexers')).toEqual({ kind: 'unavailable' })
  expect(repo.finish).toHaveBeenCalledWith(
    'probe-indexers',
    queue.enqueue.mock.calls[1][1],
    'queued',
    expect.any(Number),
    'dispatch',
  )
})

it('starts a queued run only while it can acquire it', async () => {
  const repo = repository()
  const execute = vi.fn()
  const trace = continueTrace({})
  const task = { type: 'background_task', taskId: 'probe-indexers', runId: 'run' } as const
  repo.start.mockResolvedValueOnce(false)
  await runManualTask(repo, execute, task, trace)
  await runManualTask(repo, execute, task, trace)
  await runManualTask(repo, execute, { ...task, taskId: 'missing' }, trace)
  expect(execute).toHaveBeenCalledExactlyOnceWith(task.taskId, 'manual', trace)
  expect(repo.finish).toHaveBeenCalledExactlyOnceWith(task.taskId, task.runId, 'running', expect.any(Number), null)
})

it('records an execution failure and continues with other due tasks', async () => {
  const repo = repository()
  const execute = vi.fn().mockRejectedValueOnce(new TypeError('upstream failed')).mockResolvedValue(undefined)
  repo.claim.mockResolvedValueOnce(false)
  await runCronTasks(repo, execute, 'frequent')
  expect(execute).toHaveBeenCalledTimes(8)
  expect(execute).toHaveBeenNthCalledWith(1, 'fulfil-requests', 'frequent', expect.any(Object))
  expect(repo.finish).toHaveBeenNthCalledWith(
    1,
    'fulfil-requests',
    expect.any(String),
    'running',
    expect.any(Number),
    'execution',
  )
  expect(repo.finish).toHaveBeenLastCalledWith('match-music', expect.any(String), 'running', expect.any(Number), null)
  expect(repo.claim.mock.calls[0][1]).toMatchObject({ status: 'running', trigger: 'scheduled' })
})
