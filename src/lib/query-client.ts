import { QueryClient } from '@tanstack/react-query'
import { ApiError } from './api/client'

/**
 * A read the server answered is not asked again by itself: a 4xx will not change, and a 429 or
 * 503 means a service is busy, where a second request only adds to its load. A read that never
 * reached the server (a network error) is tried once more.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && !(error instanceof ApiError)
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: shouldRetryQuery,
    },
  },
})
