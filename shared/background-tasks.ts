import { z } from 'zod'

export const BACKGROUND_TASK_AREAS = ['discovery', 'library', 'system'] as const
export type BackgroundTaskArea = (typeof BACKGROUND_TASK_AREAS)[number]

export const BACKGROUND_TASK_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'deferred'] as const
export const BACKGROUND_TASK_TRIGGERS = ['scheduled', 'manual'] as const
export const BACKGROUND_TASK_FAILURES = ['execution', 'dispatch', 'interrupted'] as const

const epochMillis = z.int().nonnegative()
export const backgroundTaskRunSchema = z.object({
  id: z.uuidv7(),
  status: z.enum(BACKGROUND_TASK_STATUSES),
  trigger: z.enum(BACKGROUND_TASK_TRIGGERS),
  queuedAt: epochMillis,
  startedAt: epochMillis.nullable(),
  finishedAt: epochMillis.nullable(),
  failure: z.enum(BACKGROUND_TASK_FAILURES).nullable(),
})

export const backgroundTaskCollectionSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      area: z.enum(BACKGROUND_TASK_AREAS),
      canRunManually: z.boolean(),
      schedules: z.array(z.object({ intervalMinutes: z.int().positive(), nextAt: epochMillis })).min(1),
      // The run to show as the task's state, and its latest runs, newest first.
      run: backgroundTaskRunSchema.nullable(),
      runs: z.array(backgroundTaskRunSchema),
    }),
  ),
})

export type BackgroundTaskRun = z.infer<typeof backgroundTaskRunSchema>
export type BackgroundTask = z.infer<typeof backgroundTaskCollectionSchema>['items'][number]
