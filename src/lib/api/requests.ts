import type { RequestStatus, RequestSummary } from '@shared/types'
import { apiRequest, jsonBody, query } from './client'

export interface RequestPage {
  items: RequestSummary[]
  total: number
}

export async function listRequests(input: {
  status?: RequestStatus
  requestedByUserId?: string
  page: number
  pageSize: number
}): Promise<RequestPage> {
  const result = await apiRequest<{
    items: Array<Omit<RequestSummary, 'download'> & { download?: RequestSummary['download'] }>
    pagination: { totalItems: number }
  }>(`/api/requests${query({ ...input, include: 'download' })}`, 'Failed to load requests.')
  return {
    items: result.items.map((item) => ({ ...item, download: item.download ?? null })),
    total: result.pagination.totalItems,
  }
}

/** Requests a film, a season of a series, a book or an album; titles are stored in `language`. */
export function createRequest(input: { mediaKey: string; seasonNumber?: number }, language: string) {
  const init = jsonBody(input)
  init.headers = { 'Accept-Language': language }
  return apiRequest<RequestSummary>('/api/requests', 'Failed to submit the request.', init)
}

export function withdrawRequest(id: string): Promise<void> {
  return apiRequest(`/api/requests/${encodeURIComponent(id)}`, 'Failed to withdraw the request.', {
    method: 'DELETE',
  })
}

export function approveRequest(id: string) {
  return apiRequest<RequestSummary>(
    `/api/requests/${encodeURIComponent(id)}/approval`,
    'Failed to approve the request.',
    { method: 'PUT' },
  )
}

export function rejectRequest(id: string, reason: string) {
  return apiRequest<RequestSummary>(
    `/api/requests/${encodeURIComponent(id)}/rejection`,
    'Failed to reject the request.',
    { method: 'PUT', body: JSON.stringify(reason ? { reason } : {}) },
  )
}
