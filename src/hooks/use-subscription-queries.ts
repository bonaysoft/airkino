import type { SubscriptionInput, SubscriptionSubject } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { followSubject, listSubscriptions, unfollowSubject } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** The member's follows of one kind (ADR 0022). */
export function useSubscriptions(subject: SubscriptionSubject, enabled = true) {
  return useQuery({
    queryKey: queryKeys.subscriptions(subject),
    queryFn: () => listSubscriptions(subject),
    enabled,
  })
}

function useSubscriptionMutation<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['subscriptions'] }),
        client.invalidateQueries({ queryKey: queryKeys.novels.follows }),
        // Ending a follow withdraws its requests that have not started downloading; an author
        // page reads its follow with the requests.
        client.invalidateQueries({ queryKey: queryKeys.requests.root }),
        client.invalidateQueries({ queryKey: queryKeys.availability.root }),
      ]),
  })
}

/** Follows a subject, or changes how it is followed. */
export function useFollow() {
  return useSubscriptionMutation((input: { subjectKey: string } & SubscriptionInput) => {
    const { subjectKey, ...settings } = input
    return followSubject(subjectKey, settings)
  })
}

/** Stops following a subject. */
export function useUnfollow() {
  return useSubscriptionMutation((subjectKey: string) => unfollowSubject(subjectKey))
}
