import type { createDb } from '@server/db/client'
import { backgroundTasks } from '@server/db/schema'
import type { BackgroundTasksRepo } from '@server/usecases/ports'
import { and, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm'

export function createBackgroundTasksRepo(db: ReturnType<typeof createDb>): BackgroundTasksRepo {
  return {
    async list() {
      const rows = await db.select().from(backgroundTasks).where(isNull(backgroundTasks.deletedAt))
      return rows.map((row) => ({
        id: row.runId,
        taskId: row.id,
        status: row.status,
        trigger: row.trigger,
        failure: row.failure,
        queuedAt: row.queuedAt,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
      }))
    },
    async claim(taskId, run, staleBefore, previousRunId) {
      const { id: runId, ...state } = run
      const row = { ...state, runId, updatedAt: run.queuedAt }
      const claimed = await db
        .insert(backgroundTasks)
        .values({ id: taskId, createdAt: run.queuedAt, ...row })
        .onConflictDoUpdate({
          target: backgroundTasks.id,
          set: row,
          setWhere: and(
            isNull(backgroundTasks.deletedAt),
            previousRunId === undefined
              ? or(
                  inArray(backgroundTasks.status, ['succeeded', 'failed', 'deferred']),
                  lte(backgroundTasks.updatedAt, staleBefore),
                )
              : and(eq(backgroundTasks.runId, previousRunId), eq(backgroundTasks.status, 'deferred')),
          ),
        })
        .returning({ id: backgroundTasks.id })
      return claimed.length > 0
    },
    async start(taskId, runId, now, staleBefore) {
      const started = await db
        .update(backgroundTasks)
        .set({ status: 'running', startedAt: now, updatedAt: now })
        .where(
          and(
            eq(backgroundTasks.id, taskId),
            eq(backgroundTasks.runId, runId),
            eq(backgroundTasks.status, 'queued'),
            gt(backgroundTasks.updatedAt, staleBefore),
            isNull(backgroundTasks.deletedAt),
          ),
        )
        .returning({ id: backgroundTasks.id })
      return started.length > 0
    },
    async finish(taskId, runId, expected, finishedAt, outcome) {
      await db
        .update(backgroundTasks)
        .set({ ...outcome, finishedAt, updatedAt: finishedAt })
        .where(
          and(
            eq(backgroundTasks.id, taskId),
            eq(backgroundTasks.runId, runId),
            eq(backgroundTasks.status, expected),
            isNull(backgroundTasks.deletedAt),
          ),
        )
    },
  }
}
