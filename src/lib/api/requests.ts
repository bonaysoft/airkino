import type {
  ArtistFollowScope,
  AuthorFollowFormat,
  BookFormat,
  OwnRequestPolicy,
  RequestListGroup,
  RequestRelease,
  RequestStatus,
  RequestSummary,
} from '@shared/types'
import { apiRequest, jsonBody, query } from './client'

export interface RequestPage {
  items: RequestSummary[]
  total: number
}

export async function listRequests(input: {
  status?: RequestStatus
  group?: RequestListGroup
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

/** Requests a film, a season of a series, a book, an album, a song, or an artist or author (follow); titles are stored in `language`. */
export function createRequest(
  input: {
    mediaKey: string
    seasonNumber?: number
    follow?: boolean
    followScope?: ArtistFollowScope
    followFormat?: AuthorFollowFormat
    bookFormat?: BookFormat
  },
  language: string,
) {
  const init = jsonBody(input)
  init.headers = { 'Accept-Language': language }
  return apiRequest<RequestSummary>('/api/requests', 'Failed to submit the request.', init)
}

/** Whether the signed-in user's requests are approved as they are made. */
export function getOwnRequestPolicy(): Promise<OwnRequestPolicy> {
  return apiRequest<OwnRequestPolicy>('/api/request-policy', 'Failed to load your request policy.')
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

/** Cancels a downloading request: its download stops and the request is withdrawn. */
export function cancelRequest(id: string): Promise<void> {
  return apiRequest(`/api/requests/${encodeURIComponent(id)}/cancellation`, 'Failed to cancel the request.', {
    method: 'PUT',
  })
}

/** Searches for a waiting request now. */
export function searchRequestNow(id: string) {
  return apiRequest<RequestSummary>(
    `/api/requests/${encodeURIComponent(id)}/searches`,
    'Failed to search for the request.',
    { method: 'POST' },
  )
}

export function setRequestFollow(id: string, follow: boolean) {
  return apiRequest<RequestSummary>(`/api/requests/${encodeURIComponent(id)}/follow`, 'Failed to change following.', {
    method: 'PUT',
    body: JSON.stringify({ follow }),
  })
}

/** Every release the indexers find for a request, judged by the rules (administrators). */
export async function listRequestReleases(id: string): Promise<RequestRelease[]> {
  const result = await apiRequest<{ items: RequestRelease[] }>(
    `/api/requests/${encodeURIComponent(id)}/releases`,
    'Failed to search releases.',
  )
  return result.items
}

/** Fulfils a request with a release an administrator picked. */
export function fulfilRequest(id: string, release: RequestRelease) {
  return apiRequest<RequestSummary>(
    `/api/requests/${encodeURIComponent(id)}/fulfilment`,
    'Failed to start the download.',
    {
      method: 'PUT',
      body: JSON.stringify({
        title: release.title,
        magnetUrl: release.magnetUrl,
        infoHash: release.infoHash,
        indexer: release.indexer,
      }),
    },
  )
}
