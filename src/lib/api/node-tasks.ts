import type { DownloadTaskGroup } from '@shared/download-task-groups'
import type { AdminDownloadTaskDetails, AdminDownloadTaskPage } from '@shared/types/acquisition'
import { apiRequest, query } from './client'

export interface NodeTaskFilter {
  group?: DownloadTaskGroup
  downloaderId?: string
  requesterId?: string
}

/** Administrators only: every user's downloads, newest first, with each group's count. */
export function listNodeTasks(filter: NodeTaskFilter & { page: number; pageSize: number }) {
  return apiRequest<AdminDownloadTaskPage>(`/api/node-tasks${query({ ...filter })}`, 'Failed to load the tasks.')
}

/** Administrators only: one download with its torrent's pieces and files and its storage. */
export function getNodeTask(id: string) {
  return apiRequest<AdminDownloadTaskDetails>(`/api/node-tasks/${encodeURIComponent(id)}`, 'Failed to load the task.')
}

/** Stops a download; administrators may stop any user's. */
export function cancelDownloadTask(id: string) {
  return apiRequest<unknown>(
    `/api/downloads/${encodeURIComponent(id)}/cancellation`,
    'Failed to cancel the download.',
    {
      method: 'PUT',
    },
  )
}
