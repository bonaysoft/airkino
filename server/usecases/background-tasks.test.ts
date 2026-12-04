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
  expect(tasks).toHaveLength(13)
  expect(tasks.find(({ id }) => id === 'rebuild-collections')).toEqual({
    id: 'rebuild-collections',
    area: 'library',
    canRunManually: true,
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
  expect(await queueBackgroundTask(repo, queue, 'clean-expired-data')).toEqual({ kind: 'automatic' })
  expect(repo.claim).not.toHaveBeenCalled()
  repo.claim.mockResolvedValueOnce(false)
  expect(await queueBackgroundTask(repo, queue, 'check-service-health')).toEqual({ kind: 'busy' })
  expect(queue.enqueue).not.toHaveBeenCalled()
  expect(await queueBackgroundTask(repo, queue, 'check-service-health')).toMatchObject({
    kind: 'accepted',
    run: { status: 'queued', trigger: 'manual' },
  })
  expect(await queueBackgroundTask(repo, queue, 'check-service-health')).toEqual({ kind: 'unavailable' })
  expect(repo.finish).toHaveBeenCalledWith(
    'check-service-health',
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

it('continues sibling steps and later tasks after a scheduled failure', async () => {
  const repo = repository()
  const execute = vi.fn().mockRejectedValueOnce(new TypeError('upstream failed')).mockResolvedValue(undefined)
  await runCronTasks(repo, execute, 'frequent')
  expect(execute).toHaveBeenCalledTimes(10)
  expect(execute).toHaveBeenNthCalledWith(1, 'probe-indexers', 'frequent', expect.any(Object))
  expect(execute).toHaveBeenNthCalledWith(2, 'check-instance-health', 'frequent', expect.any(Object))
  expect(repo.finish).toHaveBeenNthCalledWith(
    1,
    'check-service-health',
    expect.any(String),
    'running',
    expect.any(Number),
    'execution',
  )
  expect(repo.finish).toHaveBeenLastCalledWith('match-music', expect.any(String), 'running', expect.any(Number), null)
  expect(repo.claim.mock.calls[0][1]).toMatchObject({ status: 'running', trigger: 'scheduled' })
})

it('runs one repair job for the library, including unfinished scans', async () => {
  const repo = repository()
  const execute = vi.fn()
  const trace = continueTrace({})
  await runManualTask(repo, execute, { type: 'background_task', taskId: 'repair-library-index', runId: 'run' }, trace)
  expect(execute.mock.calls.map(([step]) => step)).toEqual([
    'backfill-media-files',
    'backfill-music-files',
    'backfill-book-files',
    'backfill-media-server-catalog',
    'recover-storage-scans',
  ])
  expect(repo.finish).toHaveBeenCalledExactlyOnceWith(
    'repair-library-index',
    'run',
    'running',
    expect.any(Number),
    null,
  )
})

it('runs the recovery pass for the download queue on the maintenance schedule', async () => {
  const repo = repository()
  const execute = vi.fn()
  await runCronTasks(repo, execute, 'maintenance')
  expect(execute).toHaveBeenCalledWith('recover-download-reconciliations', 'maintenance', expect.any(Object))
  expect(execute).not.toHaveBeenCalledWith('cancel-paused-downloads', expect.any(String), expect.any(Object))
  expect(repo.finish).toHaveBeenCalledWith(
    'maintain-download-queue:recovery',
    expect.any(String),
    'running',
    expect.any(Number),
    null,
  )
})

it('shows download maintenance as running whenever either pass is still active', async () => {
  const repo = repository()
  const now = Date.UTC(2026, 11, 4, 12)
  const run: BackgroundTaskRun = {
    id: 'pass',
    status: 'running',
    trigger: 'scheduled',
    queuedAt: now - 200,
    startedAt: now - 200,
    finishedAt: null,
    failure: null,
  }
  const done: BackgroundTaskRun = { ...run, id: 'done', status: 'succeeded', queuedAt: now - 100, finishedAt: now }
  const first = 'maintain-download-queue'
  const second = 'maintain-download-queue:recovery'
  for (const rows of [
    [
      { taskId: first, ...run },
      { taskId: second, ...done },
    ],
    [
      { taskId: first, ...done },
      { taskId: second, ...run },
    ],
  ]) {
    repo.list.mockResolvedValueOnce(rows)
    expect((await listBackgroundTasks(repo, now)).find(({ id }) => id === first)?.run).toEqual(run)
  }
  repo.list.mockResolvedValueOnce([
    { taskId: first, ...done, id: 'earlier', queuedAt: now - 200 },
    { taskId: second, ...done },
  ])
  expect((await listBackgroundTasks(repo, now)).find(({ id }) => id === first)?.run).toEqual(done)
})
