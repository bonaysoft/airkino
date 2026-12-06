import type { DownloaderOrder } from '@shared/downloader-order'
import type {
  DownloaderChoice,
  DownloaderDetails,
  DownloaderHealth,
  DownloaderInput,
  DownloaderJoinCode,
  DownloaderSummary,
} from '@shared/types/acquisition'
import type { ConnectionPatch } from '@shared/types/common'
import { apiRequest, jsonBody, mergePatch } from './client'

/** Administrators only: the full shared downloaders. */
export async function listDownloaders() {
  return apiRequest<{ items: DownloaderSummary[] }>('/api/downloaders', 'Failed to load downloaders.')
}

/** Administrators only: the enabled node downloaders automatic downloads try, first choice first. */
export async function getDownloaderOrder() {
  return apiRequest<DownloaderOrder>('/api/downloader-order', 'Failed to load the downloader order.')
}

/** Administrators only: saves the order automatic downloads try the downloaders in. */
export async function setDownloaderOrder(order: string[]) {
  return apiRequest<DownloaderOrder>('/api/downloader-order', 'Failed to save the downloader order.', {
    ...jsonBody({ order }),
    method: 'PUT',
  })
}

/** Any user: the enabled shared downloaders to choose from when downloading. */
export async function listDownloaderChoices() {
  return apiRequest<{ items: DownloaderChoice[] }>('/api/downloaders', 'Failed to load downloaders.')
}

export async function createDownloader(input: DownloaderInput) {
  return apiRequest<DownloaderSummary>('/api/downloaders', 'Failed to create downloader.', jsonBody(input))
}

export async function getDownloader(id: string) {
  return apiRequest<DownloaderDetails>(`/api/downloaders/${id}`, 'Failed to load downloader.')
}

export async function updateDownloader(id: string, input: ConnectionPatch<DownloaderInput>) {
  return apiRequest<DownloaderSummary>(`/api/downloaders/${id}`, 'Failed to update downloader.', {
    ...mergePatch(input),
  })
}

export async function deleteDownloader(id: string) {
  return apiRequest<void>(`/api/downloaders/${id}`, 'Failed to delete downloader.', {
    method: 'DELETE',
  })
}

export async function checkDownloaderHealth(id: string) {
  return apiRequest<DownloaderHealth>(`/api/downloaders/${id}/health`, 'Failed to check downloader health.', {
    method: 'GET',
    cache: 'no-store',
  })
}

/** Issues a one-time join code for the downloader; unused earlier codes stop working. */
export async function issueDownloaderJoinCode(downloaderId: string) {
  return apiRequest<DownloaderJoinCode>(`/api/downloaders/${downloaderId}/join-codes`, 'Failed to issue a join code.', {
    method: 'POST',
  })
}
