import type { RequestStatus, RequestSummary } from '@shared/types'
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { getTmdbLanguage } from '@/i18n'
import { approveRequest, createRequest, listRequests, rejectRequest, withdrawRequest } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export const requestStatusFilters = ['pending', 'approved', 'completed', 'rejected', 'all'] as const
export type RequestStatusFilter = (typeof requestStatusFilters)[number]

const pageSize = 20
const pollIntervalMs = 5_000
const terminalDownloadStatuses = new Set(['completed', 'failed', 'canceled'])

function statusParam(status: RequestStatusFilter): RequestStatus | undefined {
  return status === 'all' ? undefined : status
}

/** An approved request whose download is still moving, so its progress is worth refreshing. */
export function isRequestDownloadActive(request: RequestSummary) {
  return (
    request.status === 'approved' && Boolean(request.download && !terminalDownloadStatuses.has(request.download.status))
  )
}

export function useRequests(status: RequestStatusFilter, requestedByUserId?: string) {
  return useInfiniteQuery({
    queryKey: queryKeys.requests.list(status, requestedByUserId),
    queryFn: ({ pageParam }) =>
      listRequests({ status: statusParam(status), requestedByUserId, page: pageParam, pageSize }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? pages.length + 1 : undefined
    },
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.items.some(isRequestDownloadActive)) ? pollIntervalMs : false,
    refetchOnWindowFocus: true,
  })
}

/** The number of requests in each status, for the header segments. */
export function useRequestCounts(requestedByUserId?: string): Partial<Record<RequestStatusFilter, number>> {
  const results = useQueries({
    queries: requestStatusFilters.map((status) => ({
      queryKey: queryKeys.requests.count(status, requestedByUserId),
      queryFn: () => listRequests({ status: statusParam(status), requestedByUserId, page: 1, pageSize: 1 }),
      refetchOnWindowFocus: true,
    })),
  })
  const counts: Partial<Record<RequestStatusFilter, number>> = {}
  requestStatusFilters.forEach((status, index) => {
    const total = results[index]?.data?.total
    if (total !== undefined) counts[status] = total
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

function useRequestMutation<T>(mutationFn: (input: T) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.requests.root }),
        // A request changes where its title stands.
        queryClient.invalidateQueries({ queryKey: queryKeys.availability.root }),
      ]),
  })
}

export function useCreateRequest() {
  const { i18n } = useTranslation()
  return useRequestMutation((input: { mediaKey: string; seasonNumber?: number }) =>
    createRequest(input, getTmdbLanguage(i18n.language)),
  )
}

export function useWithdrawRequest() {
  return useRequestMutation((id: string) => withdrawRequest(id))
}

export function useApproveRequest() {
  return useRequestMutation((id: string) => approveRequest(id))
}

export function useRejectRequest() {
  return useRequestMutation((input: { id: string; reason: string }) => rejectRequest(input.id, input.reason))
}
