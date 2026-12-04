import { generateUuidV7 } from '@server/domain/uuidv7'
import { continueTrace, type TraceCarrier, type TraceContext } from '@server/observability/trace'
import type { BackgroundTask, BackgroundTaskArea, BackgroundTaskRun } from '@shared/background-tasks'
import type { BackgroundTaskQueue, BackgroundTasksRepo } from './ports'

export const FREQUENT_CRON = '*/30 * * * *'
// Longer than a Cloudflare Cron or Queue invocation. A killed worker cannot hold the task forever.
const ACTIVE_TIMEOUT_MS = 30 * 60_000

type Cadence = 'frequent' | 'maintenance'
type TaskDefinition<Step extends string> = {
  area: BackgroundTaskArea
  canRunManually: boolean
  frequent?: readonly Step[]
  maintenance?: readonly Step[]
  maintenanceRunKey?: string
}

const tasks = {
  'check-service-health': {
    area: 'system',
    canRunManually: true,
    frequent: ['probe-indexers', 'check-instance-health'],
  },
  'fulfil-requests': {
    area: 'discovery',
    canRunManually: true,
    frequent: ['fulfil-requests'],
  },
  'search-subtitles': {
    area: 'discovery',
    canRunManually: true,
    frequent: ['search-subtitles'],
  },
  // Each followed novel is read at most hourly; a frequent pass reads only those due (ADR 0018).
  'check-followed-novels': {
    area: 'discovery',
    canRunManually: true,
    frequent: ['check-followed-novels'],
  },
  'deliver-notifications': {
    area: 'system',
    canRunManually: false,
    frequent: ['deliver-notifications'],
  },
  'clean-expired-data': {
    area: 'system',
    canRunManually: false,
    maintenance: ['purge-removed-members', 'expire-torrent-snapshots'],
  },
  'maintain-download-queue': {
    area: 'system',
    canRunManually: false,
    frequent: ['cancel-paused-downloads', 'reroute-downloads'],
    maintenance: ['recover-download-reconciliations'],
    // At the six-hour boundary the recovery pass must run even if the frequent pass is busy.
    maintenanceRunKey: 'maintain-download-queue:recovery',
  },
  'sync-external-libraries': {
    area: 'library',
    canRunManually: true,
    maintenance: ['recover-connector-syncs', 'sync-connectors', 'sync-import-lists'],
  },
  'repair-library-index': {
    area: 'library',
    canRunManually: true,
    maintenance: [
      'backfill-media-files',
      'backfill-music-files',
      'backfill-book-files',
      'backfill-media-server-catalog',
      'recover-storage-scans',
    ],
  },
  'refresh-library-metadata': {
    area: 'library',
    canRunManually: true,
    maintenance: ['refresh-library-metadata'],
  },
  'rebuild-collections': {
    area: 'library',
    canRunManually: true,
    frequent: ['rebuild-collections'],
    maintenance: ['rebuild-collections'],
  },
  'match-music': {
    area: 'library',
    canRunManually: true,
    frequent: ['match-music'],
  },
  'refresh-service-access': {
    area: 'system',
    canRunManually: false,
    maintenance: ['refresh-zpan-sessions', 'sync-license'],
  },
} as const satisfies Record<string, TaskDefinition<string>>

type StepsOf<T> = T extends TaskDefinition<infer Step> ? Step : never
export type BackgroundTaskStep = StepsOf<(typeof tasks)[keyof typeof tasks]>
export type BackgroundTaskMode = Cadence | 'manual'
type TaskAction = (step: BackgroundTaskStep, mode: BackgroundTaskMode, trace: TraceContext) => Promise<unknown>

const definitions = new Map<string, TaskDefinition<BackgroundTaskStep>>(Object.entries(tasks))
const cadences = ['frequent', 'maintenance'] as const
const intervals: Record<Cadence, number> = { frequent: 30, maintenance: 360 }
// Runs queued by the previous release can still arrive with an individual step as their ID.
const legacySteps = new Set<string>(
  Array.from(definitions.values()).flatMap((task) => [...(task.frequent ?? []), ...(task.maintenance ?? [])]),
)

function isLegacyStep(id: string): id is BackgroundTaskStep {
  return legacySteps.has(id)
}

export type BackgroundTaskMessage = TraceCarrier & { type: 'background_task'; taskId: string; runId: string }

export async function listBackgroundTasks(repo: BackgroundTasksRepo, now = Date.now()): Promise<BackgroundTask[]> {
  const runs = new Map((await repo.list()).map(({ taskId, ...run }) => [taskId, run]))
  return Array.from(definitions, ([id, task]) => ({
    id,
    area: task.area,
    canRunManually: task.canRunManually,
    schedules: cadences
      .filter((cadence) => task[cadence])
      .map((cadence) => {
        const intervalMinutes = intervals[cadence]
        const period = intervalMinutes * 60_000
        return { intervalMinutes, nextAt: (Math.floor(now / period) + 1) * period }
      }),
    run: task.maintenanceRunKey
      ? currentRun(runs.get(id), runs.get(task.maintenanceRunKey), now)
      : visibleRun(runs.get(id), now),
  }))
}

function currentRun(first: BackgroundTaskRun | undefined, second: BackgroundTaskRun | undefined, now: number) {
  const main = visibleRun(first, now)
  const extra = visibleRun(second, now)
  if (!main || !extra) return main ?? extra
  // Keep a running pass visible while the other pass finishes.
  if (main.status === 'running' && extra.status !== 'running') return main
  if (extra.status === 'running' && main.status !== 'running') return extra
  return main.queuedAt >= extra.queuedAt ? main : extra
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
  const task = definitions.get(taskId)
  if (!task) return { kind: 'missing' } as const
  if (!task.canRunManually) return { kind: 'automatic' } as const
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
  const task = definitions.get(taskId)
  const steps = task?.maintenance ?? task?.frequent ?? (isLegacyStep(taskId) ? [taskId] : undefined)
  if (!steps) return
  const now = Date.now()
  if (!(await repo.start(taskId, runId, now, now - ACTIVE_TIMEOUT_MS))) return
  await executeTask(repo, execute, taskId, runId, steps, 'manual', trace)
}

export async function runCronTasks(repo: BackgroundTasksRepo, execute: TaskAction, cadence: Cadence) {
  for (const [taskId, task] of definitions) {
    const steps = task[cadence]
    if (!steps) continue
    const trace = continueTrace({})
    const now = Date.now()
    const run = newRun('scheduled', now)
    const runKey = cadence === 'maintenance' ? (task.maintenanceRunKey ?? taskId) : taskId
    if (await repo.claim(runKey, run, now - ACTIVE_TIMEOUT_MS)) {
      await executeTask(repo, execute, taskId, run.id, steps, cadence, trace, runKey)
    }
  }
}

async function executeTask(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  taskId: string,
  runId: string,
  steps: readonly BackgroundTaskStep[],
  mode: BackgroundTaskMode,
  trace: TraceContext,
  runKey = taskId,
) {
  const errors: { step: BackgroundTaskStep; errorClass: string }[] = []
  for (const step of steps) {
    try {
      await execute(step, mode, trace)
    } catch (error) {
      errors.push({ step, errorClass: error instanceof Error ? error.name : 'UnknownError' })
    }
  }
  const failure = errors.length > 0 ? 'execution' : null
  await repo.finish(runKey, runId, 'running', Date.now(), failure)
  const record = JSON.stringify({
    event: 'background_task.completed',
    taskId,
    runId,
    status: failure ? 'failed' : 'succeeded',
    errors: failure ? errors : undefined,
    traceId: trace.traceId,
    spanId: trace.spanId,
  })
  if (failure) console.error(record)
  else console.info(record)
}
