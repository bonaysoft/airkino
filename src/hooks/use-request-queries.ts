import type { RequestListGroup, RequestRelease, RequestStatus, RequestSummary } from '@shared/types/requests'
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getTmdbLanguage } from '@/i18n'
import {
  approveRequest,
  cancelRequest,
  createRequest,
  fulfilRequest,
  getOwnRequestPolicy,
  listRequestReleases,
  listRequests,
  rejectRequest,
  searchRequestNow,
  withdrawRequest,
} from '@/lib/api'
import { isLiveConnected } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

const pageSize = 30
const pollIntervalMs = 5_000
const terminalDownloadStatuses = new Set(['completed', 'failed', 'canceled'])

/** A list of requests: by status, by group, or every request. */
export interface RequestFilter {
  status?: RequestStatus
  group?: RequestListGroup
}

/** My requests' tabs (requests.html): on the way, recently added, not approved. */
export const myRequestTabs = ['active', 'completed', 'rejected'] as const
export type MyRequestTab = (typeof myRequestTabs)[number]

export const myRequestTabFilters: Record<MyRequestTab, RequestFilter> = {
  active: { group: 'active' },
  completed: { status: 'completed' },
  rejected: { status: 'rejected' },
}

/** Request approvals' tabs (admin-requests.html): awaiting approval, could not fetch, every request. */
export const approvalTabs = ['pending', 'attention', 'all'] as const
export type ApprovalTab = (typeof approvalTabs)[number]

export const approvalTabFilters: Record<ApprovalTab, RequestFilter> = {
  pending: { status: 'pending' },
  attention: { group: 'attention' },
  all: {},
}

function filterKey(filter: RequestFilter): string {
  return filter.group ?? filter.status ?? 'all'
}

/** A request whose download is still moving, so its progress is worth refreshing. */
export function isRequestDownloadActive(request: RequestSummary) {
  return Boolean(request.download && !terminalDownloadStatuses.has(request.download.status))
}

/** The download's progress from 0 to 100, or null before its size is known. */
export function requestProgress(request: RequestSummary): number | null {
  const download = request.download
  if (!download?.totalBytes) return null
  return Math.min(100, Math.round((download.downloadedBytes / download.totalBytes) * 100))
}

export function useRequests(filter: RequestFilter, requestedByUserId?: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.requests.list(filterKey(filter), requestedByUserId),
    enabled,
    queryFn: ({ pageParam }) => listRequests({ ...filter, requestedByUserId, page: pageParam, pageSize }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? pages.length + 1 : undefined
    },
    refetchInterval: (query) =>
      !isLiveConnected() && query.state.data?.pages.some((page) => page.items.some(isRequestDownloadActive))
        ? pollIntervalMs
        : false,
    refetchOnWindowFocus: true,
  })
}

/** How many requests each filter holds, for the tab counts. */
export function useRequestCounts<T extends string>(
  filters: Record<T, RequestFilter>,
  requestedByUserId?: string,
): Partial<Record<T, number>> {
  const entries = Object.entries(filters) as Array<[T, RequestFilter]>
  const results = useQueries({
    queries: entries.map(([, filter]) => ({
      queryKey: queryKeys.requests.count(filterKey(filter), requestedByUserId),
      queryFn: () => listRequests({ ...filter, requestedByUserId, page: 1, pageSize: 1 }),
      refetchOnWindowFocus: true,
    })),
  })
  const counts: Partial<Record<T, number>> = {}
  entries.forEach(([tab], index) => {
    const total = results[index]?.data?.total
    if (total !== undefined) counts[tab] = total
  })
  return counts
}

/** Pending requests across every user, for an administrator's sidebar badge. */
export function usePendingRequestCount(enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.requests.count('pending', undefined),
    queryFn: () => listRequests({ status: 'pending', page: 1, pageSize: 1 }),
    enabled,
    refetchOnWindowFocus: true,
  })
  return enabled ? query.data?.total : undefined
}

/**
 * The signed-in user's requests that are on the way, for the top bar's Activity. It polls only
 * while one of them is downloading and the live connection is down.
 */
export function useActivityRequests(userId: string) {
  return useQuery({
    queryKey: queryKeys.requests.list('activity', userId),
    queryFn: () => listRequests({ group: 'active', requestedByUserId: userId, page: 1, pageSize: 20 }),
    refetchInterval: (query) =>
      !isLiveConnected() && query.state.data?.items.some(isRequestDownloadActive) ? pollIntervalMs * 3 : false,
    refetchOnWindowFocus: true,
  })
}

/** The releases found for a request, for the administrator's manual pick. */
export function useRequestReleases(requestId: string | null) {
  return useQuery({
    queryKey: ['requests', 'releases', requestId ?? ''] as const,
    queryFn: () => listRequestReleases(requestId as string),
    enabled: Boolean(requestId),
    staleTime: 60_000,
    retry: false,
  })
}

function useRequestMutation<T, R = unknown>(mutationFn: (input: T) => Promise<R>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.requests.root }),
        queryClient.invalidateQueries({ queryKey: ['music', 'drive', 'page'] }),
        // A request changes where its title stands.
        queryClient.invalidateQueries({ queryKey: queryKeys.availability.root }),
        queryClient.invalidateQueries({ queryKey: queryKeys.downloadTasksRoot }),
        // Requesting marks the work wanted, or liked for music, on the member's list (ADR 0022).
        queryClient.invalidateQueries({ queryKey: queryKeys.library.root }),
        queryClient.invalidateQueries({ queryKey: ['music', 'library'] }),
      ]),
  })
}

export function useCreateRequest() {
  const { i18n } = useTranslation()
  return useRequestMutation((input: Parameters<typeof createRequest>[0]) =>
    createRequest(input, getTmdbLanguage(i18n.language)),
  )
}

/** One request per season, made in order; each season's outcome is reported. */
export function useCreateSeasonRequests() {
  const { i18n } = useTranslation()
  return useRequestMutation((input: { mediaKey: string; seasons: Array<{ seasonNumber: number }> }) =>
    settleInOrder(input.seasons, (season) =>
      createRequest({ mediaKey: input.mediaKey, seasonNumber: season.seasonNumber }, getTmdbLanguage(i18n.language)),
    ),
  )
}

/** One request per work, made in order (an artist's albums, an author's books); each one's outcome is reported. */
export function useCreateRequests() {
  const { i18n } = useTranslation()
  return useRequestMutation((items: readonly { mediaKey: string }[]) =>
    settleInOrder(items, (item) => createRequest(item, getTmdbLanguage(i18n.language))),
  )
}

async function settleInOrder<T, R>(items: readonly T[], run: (item: T) => Promise<R>) {
  const results: PromiseSettledResult<R>[] = []
  for (const item of items) {
    try {
      results.push({ status: 'fulfilled', value: await run(item) })
    } catch (reason) {
      results.push({ status: 'rejected', reason })
    }
  }
  return results
}

/** Whether the signed-in user's requests are approved as they are made. */
export function useRequestPolicy(enabled = true) {
  return useQuery({
    queryKey: queryKeys.requests.policy,
    queryFn: getOwnRequestPolicy,
    enabled,
    staleTime: 60_000,
  })
}

export function useWithdrawRequest() {
  return useRequestMutation((id: string) => withdrawRequest(id))
}

export function useCancelRequest() {
  return useRequestMutation((id: string) => cancelRequest(id))
}

export function useSearchRequestNow() {
  return useRequestMutation((id: string) => searchRequestNow(id))
}

export function useApproveRequest() {
  return useRequestMutation((id: string) => approveRequest(id))
}

export function useRejectRequest() {
  return useRequestMutation((input: { id: string; reason: string }) => rejectRequest(input.id, input.reason))
}

export function useFulfilRequest() {
  return useRequestMutation((input: { id: string; release: RequestRelease }) => fulfilRequest(input.id, input.release))
}
