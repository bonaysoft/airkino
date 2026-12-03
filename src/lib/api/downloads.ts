import type { DownloadFile, DownloadPage, LocalDownload } from '@shared/types'
import { apiRequest, jsonBody, query } from './client'

export async function listDownloadTasks(input: {
  status?: string
  page: number
  pageSize: number
}): Promise<DownloadPage> {
  const result = await apiRequest<{
    items: Array<
      Omit<
        DownloadPage['items'][number],
        'downloadedBytes' | 'storageUploadedBytes' | 'totalBytes' | 'downloadBps' | 'storageUploadBps' | 'errorMessage'
      > & {
        progress: Pick<
          DownloadPage['items'][number],
          'downloadedBytes' | 'storageUploadedBytes' | 'totalBytes' | 'downloadBps' | 'storageUploadBps'
        >
        result: { objectId: string | null } | null
        error: string | null
      }
    >
    pagination: { page: number; pageSize: number; totalItems: number }
  }>(
    `/api/downloads${query({ status: input.status, page: input.page, pageSize: input.pageSize })}`,
    'Failed to load downloads.',
  )
  return {
    items: result.items.map((item) => {
      const { progress, result, error, ...download } = item
      return {
        ...download,
        ...progress,
        errorMessage: error,
        outputObjectId: result?.objectId ?? null,
      }
    }),
    page: result.pagination.page,
    pageSize: result.pagination.pageSize,
    total: result.pagination.totalItems,
  }
}

export function createDownload(input: { resourceRef: string; downloaderId?: undefined }): Promise<LocalDownload>
export function createDownload(input: {
  resourceRef: string
  downloaderId: string
  storageId?: string
  /** The approved request this download fulfils. */
  requestId?: string
}): Promise<unknown>
export function createDownload(input: {
  resourceRef: string
  downloaderId?: string
  storageId?: string
  requestId?: string
}): Promise<unknown> {
  const init = jsonBody(input)
  if (input.downloaderId !== undefined) init.headers = { 'Idempotency-Key': crypto.randomUUID() }
  return apiRequest('/api/downloads', 'Failed to submit download.', init)
}

export function deleteDownloadTask(id: string): Promise<void> {
  return apiRequest(`/api/downloads/${encodeURIComponent(id)}`, 'Failed to remove the download.', { method: 'DELETE' })
}

/** Runs a failed or canceled download again; the API replaces it with a new download. */
/** Pauses a download its node runs; the node keeps what it downloaded. */
export function pauseDownloadTask(id: string): Promise<unknown> {
  return apiRequest(`/api/downloads/${encodeURIComponent(id)}/suspension`, 'Failed to pause the download.', {
    method: 'PUT',
  })
}

/** Resumes a paused download where it stopped. */
export function resumeDownloadTask(id: string): Promise<unknown> {
  return apiRequest(`/api/downloads/${encodeURIComponent(id)}/suspension`, 'Failed to resume the download.', {
    method: 'DELETE',
  })
}

export function retryDownloadTask(id: string): Promise<unknown> {
  return apiRequest(`/api/downloads/${encodeURIComponent(id)}/retries`, 'Failed to retry the download.', {
    method: 'POST',
  })
}

/** The video files of a download that can be played, with their stream links. */
export async function listDownloadFiles(id: string): Promise<DownloadFile[]> {
  const result = await apiRequest<{ items: DownloadFile[] }>(
    `/api/downloads/${encodeURIComponent(id)}/files`,
    'Failed to load the download files.',
  )
  return result.items
}
