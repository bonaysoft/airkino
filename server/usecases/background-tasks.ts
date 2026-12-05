import { generateUuidV7 } from '@server/domain/uuidv7'
import { continueTrace, type TraceCarrier, type TraceContext } from '@server/observability/trace'
import type { BackgroundTask, BackgroundTaskArea, BackgroundTaskRun } from '@shared/background-tasks'
import type { BackgroundTaskQueue, BackgroundTasksRepo } from './ports'

export const FREQUENT_CRON = '*/30 * * * *'
// Longer than a Cloudflare Cron or Queue invocation. A killed worker cannot hold the task forever.
const ACTIVE_TIMEOUT_MS = 30 * 60_000

export const MUSIC_CHART_CRON = '*/2 * * * *'

type Cadence = 'frequent' | 'maintenance' | 'musicCharts'
type TaskDefinition<Step extends string> = {
  area: BackgroundTaskArea
  canRunManually: boolean
  frequent?: readonly Step[]
  maintenance?: readonly Step[]
  musicCharts?: readonly Step[]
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
  // Each chart follows its own cadence (daily charts daily, new releases weekly); a pass refreshes a bounded batch.
  'refresh-music-charts': {
    area: 'discovery',
    canRunManually: true,
    musicCharts: ['refresh-music-charts'],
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

/**
 * The steps that read AirMeta. While it is cooling down after a 429 they are skipped, and the
 * next run picks them up; the other steps of the same task still run.
 */
const METADATA_STEPS: ReadonlySet<BackgroundTaskStep> = new Set<BackgroundTaskStep>([
  'fulfil-requests',
  'rebuild-collections',
  'match-music',
  'check-followed-novels',
  'refresh-music-charts',
  'sync-connectors',
  'sync-import-lists',
  'backfill-media-files',
  'backfill-music-files',
  'backfill-book-files',
  'backfill-media-server-catalog',
  'refresh-library-metadata',
])

/** AirMeta's shared cooldown as the runner sees it (see usecases/metadata-cooldown). */
export interface MetadataCooldownGate {
  /** When the cooldown ends (epoch ms), or null when AirMeta may be read. */
  until(): Promise<number | null>
  /** Holds the cooldown when `error` is AirMeta saying it is busy; tells whether it was. */
  note(error: unknown): Promise<boolean>
}

type StepsOf<T> = T extends TaskDefinition<infer Step> ? Step : never
export type BackgroundTaskStep = StepsOf<(typeof tasks)[keyof typeof tasks]>
export type BackgroundTaskMode = Cadence | 'manual'
type TaskAction = (step: BackgroundTaskStep, mode: BackgroundTaskMode, trace: TraceContext) => Promise<unknown>

const definitions = new Map<string, TaskDefinition<BackgroundTaskStep>>(Object.entries(tasks))
const cadences = ['frequent', 'maintenance', 'musicCharts'] as const
const intervals: Record<Cadence, number> = { frequent: 30, maintenance: 360, musicCharts: 2 }
// Runs queued by the previous release can still arrive with an individual step as their ID.
const legacySteps = new Set<string>(
  Array.from(definitions.values()).flatMap((task) => [
    ...(task.frequent ?? []),
    ...(task.maintenance ?? []),
    ...(task.musicCharts ?? []),
  ]),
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
    await repo.finish(taskId, run.id, 'queued', Date.now(), { status: 'failed', failure: 'dispatch' })
    return { kind: 'unavailable' } as const
  }
  return { kind: 'accepted', run } as const
}

export async function runManualTask(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  cooldown: MetadataCooldownGate,
  { taskId, runId }: BackgroundTaskMessage,
  trace: TraceContext,
) {
  const task = definitions.get(taskId)
  const steps = task?.maintenance ?? task?.frequent ?? (isLegacyStep(taskId) ? [taskId] : undefined)
  if (!steps) return
  const now = Date.now()
  if (!(await repo.start(taskId, runId, now, now - ACTIVE_TIMEOUT_MS))) return
  await executeTask(repo, execute, cooldown, taskId, runId, steps, 'manual', trace)
}

export async function runCronTasks(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  cooldown: MetadataCooldownGate,
  cadence: Cadence,
) {
  const deferred = new Map<string, string>()
  if (cadence === 'frequent') {
    const runs = (await repo.list()).filter((run) => run.status === 'deferred' && run.trigger === 'scheduled')
    if (runs.length > 0 && (await cooldown.until()) === null) {
      for (const run of runs) deferred.set(run.taskId, run.id)
    }
  }
  for (const [taskId, task] of definitions) {
    const maintenanceKey = task.maintenanceRunKey ?? taskId
    const previousRunId = cadence === 'frequent' && !task.frequent ? deferred.get(maintenanceKey) : undefined
    const mode = previousRunId ? 'maintenance' : cadence
    const steps = task[mode]
    if (!steps) continue
    const trace = continueTrace({})
    const now = Date.now()
    const run = newRun('scheduled', now)
    const runKey = mode === 'maintenance' ? maintenanceKey : taskId
    if (await repo.claim(runKey, run, now - ACTIVE_TIMEOUT_MS, previousRunId)) {
      await executeTask(repo, execute, cooldown, taskId, run.id, steps, mode, trace, runKey)
    }
  }
}

async function executeTask(
  repo: BackgroundTasksRepo,
  execute: TaskAction,
  cooldown: MetadataCooldownGate,
  taskId: string,
  runId: string,
  steps: readonly BackgroundTaskStep[],
  mode: BackgroundTaskMode,
  trace: TraceContext,
  runKey = taskId,
) {
  const errors: { step: BackgroundTaskStep; errorClass: string }[] = []
  const skipped: BackgroundTaskStep[] = []
  let busy = steps.some((step) => METADATA_STEPS.has(step)) && (await cooldown.until()) !== null
  for (const step of steps) {
    if (busy && METADATA_STEPS.has(step)) {
      skipped.push(step)
      continue
    }
    try {
      await execute(step, mode, trace)
    } catch (error) {
      if (await cooldown.note(error)) {
        busy = true
        skipped.push(step)
      } else {
        errors.push({ step, errorClass: error instanceof Error ? error.name : 'UnknownError' })
      }
    }
  }
  const failure = errors.length > 0 ? 'execution' : null
  const deferred = skipped.length > 0
  const status = deferred ? 'deferred' : failure ? 'failed' : 'succeeded'
  await repo.finish(runKey, runId, 'running', Date.now(), { status, failure })
  const record = JSON.stringify({
    event: 'background_task.completed',
    taskId,
    runId,
    status,
    errors: failure ? errors : undefined,
    skipped: deferred ? skipped : undefined,
    traceId: trace.traceId,
    spanId: trace.spanId,
  })
  if (failure) console.error(record)
  else console.info(record)
}
