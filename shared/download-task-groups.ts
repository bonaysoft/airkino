import type { DownloadTaskGroup, DownloadTaskStatus } from './types'

export type { DownloadTaskGroup }

/** The groups of Admin › Downloads › Tasks, in the order its filter lists them. */
export const DOWNLOAD_TASK_GROUPS = [
  'active',
  'queued',
  'completed',
  'failed',
] as const satisfies readonly DownloadTaskGroup[]

export const DOWNLOAD_TASK_GROUP_STATUSES: Record<DownloadTaskGroup, readonly DownloadTaskStatus[]> = {
  active: ['submitted', 'running', 'pausing', 'paused', 'resuming', 'canceling'],
  queued: ['queued', 'resolving', 'waitingSource', 'submitting', 'submissionUnknown'],
  completed: ['completed'],
  failed: ['failed', 'canceled'],
}

/** The group a status belongs to. */
export function downloadTaskGroup(status: DownloadTaskStatus): DownloadTaskGroup {
  for (const group of DOWNLOAD_TASK_GROUPS) {
    if (DOWNLOAD_TASK_GROUP_STATUSES[group].includes(status)) return group
  }
  return 'failed'
}
