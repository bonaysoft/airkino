import { generateUuidV7 } from '@server/domain/uuidv7'
import { continueTrace, type TraceCarrier, type TraceContext } from '@server/observability/trace'
import type { BackgroundTask, BackgroundTaskRun } from '@shared/background-tasks'
import type { BackgroundTaskQueue, BackgroundTasksRepo } from './ports'

export const FREQUENT_CRON = '*/30 * * * *'
// Longer than a Cloudflare Cron or Queue invocation. A killed worker cannot hold the task forever.
const ACTIVE_TIMEOUT_MS = 30 * 60_000

const taskGroups = {
  frequent: [
    'probe-indexers',
    'fulfil-requests',
    'rebuild-collections',
    'search-subtitles',
    'check-instance-health',
    'deliver-notifications',
    'cancel-paused-downloads',
    'reroute-downloads',
    'match-music',
  ],
  maintenance: [
    'purge-removed-members',
    'recover-connector-syncs',
    'sync-connectors',
    'sync-import-lists',
    'recover-download-reconciliations',
    'expire-torrent-snapshots',
    'backfill-media-files',
    'backfill-music-files',
    'backfill-book-files',
    'backfill-media-server-catalog',
    'recover-storage-scans',
    'refresh-zpan-sessions',
    'refresh-library-metadata',
    'rebuild-collections',
    'sync-license',
  ],
} as const

type Cadence = keyof typeof taskGroups
export type BackgroundTaskId = (typeof taskGroups)[Cadence][number]
export type BackgroundTaskMode = Cadence | 'manual'
type TaskAction = (taskId: BackgroundTaskId, mode: BackgroundTaskMode, trace: TraceContext) => Promise<unknown>

const cadences = ['frequent', 'maintenance'] as const
const intervals: Record<Cadence, number> = { frequent: 30, maintenance: 360 }
const taskIds = new Set<string>(cadences.flatMap((cadence) => taskGroups[cadence]))

function isTaskId(id: string): id is BackgroundTaskId {
  return taskIds.has(id)
}

export type BackgroundTaskMessage = TraceCarrier & { type: 'background_task'; taskId: string; runId: string }

export async function listBackgroundTasks(repo: BackgroundTasksRepo, now = Date.now()): Promise<BackgroundTask[]> {
  const runs = new Map((await repo.list()).map(({ taskId, ...run }) => [taskId, run]))
  return Array.from(taskIds, (id) => ({
    id,
    schedules: cadences
      .filter((cadence) => taskGroups[cadence].some((taskId) => taskId === id))
      .map((cadence) => {
        const intervalMinutes = intervals[cadence]
        const period = intervalMinutes * 60_000
        return { intervalMinutes, nextAt: (Math.floor(now / period) + 1) * period }
      }),
    run: visibleRun(runs.get(id), now),
  }))
}

function visibleRun(run: BackgroundTaskRun | undefined, now: number): BackgroundTaskRun | null {
  if (!run) return null
  const activeUntil = (run.startedAt ?? run.queuedAt) + ACTIVE_TIMEOUT_MS
  if ((run.status === 'queued' || run.status === 'running') && activeUntil <= now) {
    return { ...run, status: 'failed', failure: 'interrupted' }
  }
  return run
}

function newRun(trigger: BackgroundTaskRun['trigger'], now: number): BackgroundTaskRun {
  return {
    id: generateUuidV7(now),
    status: trigger === 'manual' ? 'queued' : 'running',
    trigger,
    queuedAt: now,
    startedAt: trigger === 'manual' ? null : now,
    finishedAt: null,
    failure: null,
  }
}

export async function queueBackgroundTask(repo: BackgroundTasksRepo, queue: BackgroundTaskQueue, taskId: string) {
  if (!isTaskId(taskId)) return { kind: 'missing' } as const
  const now = Date.now()
  const run = newRun('manual', now)
  if (!(await repo.claim(taskId, run, now - ACTIVE_TIMEOUT_MS))) return { kind: 'busy' } as const
  try {
    await queue.enqueue(taskId, run.id)
  } catch {
    await repo.finish(taskId, run.id, 'queued', Date.now(), 'dispatch')
    return { kind: 'unavailable' } as const
  }
  return { kind: 'accepted', run } as const
}

export async function runManualTask(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  { taskId, runId }: BackgroundTaskMessage,
  trace: TraceContext,
) {
  if (!isTaskId(taskId)) return
  const now = Date.now()
  if (!(await repo.start(taskId, runId, now, now - ACTIVE_TIMEOUT_MS))) return
  await executeTask(repo, execute, taskId, runId, 'manual', trace)
}

export async function runCronTasks(repo: BackgroundTasksRepo, execute: TaskAction, cadence: Cadence) {
  for (const taskId of taskGroups[cadence]) {
    const trace = continueTrace({})
    const now = Date.now()
    const run = newRun('scheduled', now)
    if (await repo.claim(taskId, run, now - ACTIVE_TIMEOUT_MS)) {
      await executeTask(repo, execute, taskId, run.id, cadence, trace)
    }
  }
}

async function executeTask(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  taskId: BackgroundTaskId,
  runId: string,
  mode: BackgroundTaskMode,
  trace: TraceContext,
) {
  let failure: BackgroundTaskRun['failure'] = null
  let errorClass: string | undefined
  try {
    await execute(taskId, mode, trace)
  } catch (error) {
    failure = 'execution'
    errorClass = error instanceof Error ? error.name : 'UnknownError'
  }
  await repo.finish(taskId, runId, 'running', Date.now(), failure)
  const record = JSON.stringify({
    event: 'background_task.completed',
    taskId,
    runId,
    status: failure ? 'failed' : 'succeeded',
    errorClass,
    traceId: trace.traceId,
    spanId: trace.spanId,
  })
  if (failure) console.error(record)
  else console.info(record)
}
