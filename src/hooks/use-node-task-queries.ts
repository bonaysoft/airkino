import { downloadTaskGroup } from '@shared/download-task-groups'
import type { AdminDownloadTask, AdminDownloadTaskPage } from '@shared/types/acquisition'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  cancelDownloadTask,
  deleteDownloadTask,
  getNodeTask,
  listNodeTasks,
  type NodeTaskFilter,
  pauseDownloadTask,
  resumeDownloadTask,
  retryDownloadTask,
} from '@/lib/api'
import { isLiveConnected } from '@/lib/live'
import { queryKeys } from '@/lib/query-keys'

const PAGE_SIZE = 30
/** The API's largest page; the running tasks on every node fit in one. */
const MAX_PAGE_SIZE = 50
/** How often a view with a running task asks again; nodes report progress every few seconds. */
const POLL_MS = 5_000

const isLive = (task: Pick<AdminDownloadTask, 'status'>) => {
  const group = downloadTaskGroup(task.status)
  return group === 'active' || group === 'queued'
}
const anyLive = (pages: AdminDownloadTaskPage[] | undefined) => Boolean(pages?.some((page) => page.items.some(isLive)))

/** Every user's downloads under the filter, page by page; polls while one of them runs and the live connection is down. */
export function useNodeTasks(filter: NodeTaskFilter) {
  return useInfiniteQuery({
    queryKey: queryKeys.nodeTasks.list(filter),
    queryFn: ({ pageParam }) => listNodeTasks({ ...filter, page: pageParam, pageSize: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return loaded < lastPage.total ? lastPage.page + 1 : undefined
    },
    refetchInterval: (query) => (!isLiveConnected() && anyLive(query.state.data?.pages) ? POLL_MS : false),
    refetchOnWindowFocus: true,
  })
}

/** The downloads running on any node, with posters, for the node cards; polls while there are any and the live connection is down. */
export function useRunningNodeTasks(poll = true) {
  return useQuery({
    queryKey: queryKeys.nodeTasks.list({ group: 'active', pageSize: MAX_PAGE_SIZE }),
    queryFn: () => listNodeTasks({ group: 'active', page: 1, pageSize: MAX_PAGE_SIZE }),
    refetchInterval: (query) =>
      poll && !isLiveConnected() && (query.state.data?.items.length ?? 0) > 0 ? POLL_MS : false,
    refetchOnWindowFocus: true,
  })
}

/** One download with its pieces, files and storage; polls while it runs and the live connection is down. */
export function useNodeTask(id: string | null) {
  return useQuery({
    queryKey: queryKeys.nodeTasks.detail(id ?? ''),
    queryFn: () => getNodeTask(id ?? ''),
    enabled: id !== null,
    refetchInterval: (query) => (!isLiveConnected() && query.state.data && isLive(query.state.data) ? POLL_MS : false),
  })
}

function useTaskMutation(mutationFn: (id: string) => Promise<unknown>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.nodeTasks.root }),
        queryClient.invalidateQueries({ queryKey: queryKeys.downloaders }),
        queryClient.invalidateQueries({ queryKey: queryKeys.downloadTasksRoot }),
      ])
    },
  })
}

/** Stops a running or waiting download. */
export function useCancelNodeTask() {
  return useTaskMutation(cancelDownloadTask)
}

/** Pauses a running download; its node keeps what it downloaded. */
export function usePauseNodeTask() {
  return useTaskMutation(pauseDownloadTask)
}

/** Resumes a paused download where it stopped. */
export function useResumeNodeTask() {
  return useTaskMutation(resumeDownloadTask)
}

/** Runs a failed or stopped download again, as a new download. */
export function useRetryNodeTask() {
  return useTaskMutation(retryDownloadTask)
}

/** Removes a finished, failed or stopped download from the list. */
export function useRemoveNodeTask() {
  return useTaskMutation(deleteDownloadTask)
}
