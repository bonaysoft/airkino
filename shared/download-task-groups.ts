import type { DownloadTaskGroup, DownloadTaskStatus } from './types/acquisition'

export type { DownloadTaskGroup }

export const DOWNLOAD_TASK_GROUPS = [
  'active',
  'queued',
  'completed',
  'failed',
] as const satisfies readonly DownloadTaskGroup[]

export const DOWNLOAD_TASK_GROUP_STATUSES: Record<DownloadTaskGroup, readonly DownloadTaskStatus[]> = {
  active: ['submitted', 'running', 'pausing', 'paused', 'resuming'],
  queued: ['queued', 'submitting', 'submissionUnknown'],
  completed: ['completed'],
  failed: ['failed', 'canceled'],
}

export function downloadTaskGroup(status: DownloadTaskStatus): DownloadTaskGroup {
  for (const group of DOWNLOAD_TASK_GROUPS) {
    if (DOWNLOAD_TASK_GROUP_STATUSES[group].includes(status)) return group
  }
  return 'failed'
}
