import type { Subscription, SubscriptionInput, SubscriptionSubject } from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { changeSubscription, followSubject, listSubscriptions, markSubscriptionSeen, unfollowSubject } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** The member's follows of one kind (ADR 0022). */
export function useSubscriptions(subject: SubscriptionSubject, enabled = true) {
  return useQuery({
    queryKey: queryKeys.subscriptions(subject),
    queryFn: () => listSubscriptions(subject),
    enabled,
  })
}

/** The member's live follow of one subject, read from their follows of its kind; undefined while loading. */
export function useSubscriptionOf(
  subject: SubscriptionSubject,
  subjectKey: string | null,
  enabled = true,
): Subscription | null | undefined {
  const follows = useSubscriptions(subject, enabled && subjectKey !== null)
  if (!follows.data) return undefined
  return follows.data.find((follow) => follow.subjectKey === subjectKey && follow.endedAt === null) ?? null
}

function useSubscriptionMutation<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['subscriptions'] }),
        // An artist page reads its follow with the music page state, and an author page with the
        // requests; ending a follow withdraws its requests that have not started downloading.
        client.invalidateQueries({ queryKey: ['music', 'drive', 'page'] }),
        client.invalidateQueries({ queryKey: queryKeys.requests.root }),
        client.invalidateQueries({ queryKey: queryKeys.availability.root }),
      ]),
  })
}

/** Follows a subject. */
export function useFollow() {
  return useSubscriptionMutation((input: { subjectKey: string } & SubscriptionInput) => {
    const { subjectKey, ...settings } = input
    return followSubject(subjectKey, settings)
  })
}

/** Changes how a followed subject is followed. */
export function useChangeFollow() {
  return useSubscriptionMutation((input: { subjectKey: string } & SubscriptionInput) => {
    const { subjectKey, ...settings } = input
    return changeSubscription(subjectKey, settings)
  })
}

/** Stops following a subject. */
export function useUnfollow() {
  return useSubscriptionMutation((subjectKey: string) => unfollowSubject(subjectKey))
}

/**
 * Opening a followed subject's page clears its new works; Saved shows the count until then. It
 * runs once per subject opened.
 */
export function useMarkFollowSeen(follow: Pick<Subscription, 'subjectKey' | 'newCount'> | null | undefined) {
  const client = useQueryClient()
  const { mutate } = useMutation({
    mutationFn: markSubscriptionSeen,
    onSuccess: () => client.invalidateQueries({ queryKey: ['subscriptions'] }),
  })
  const subjectKey = follow && follow.newCount > 0 ? follow.subjectKey : null
  useEffect(() => {
    if (subjectKey) mutate(subjectKey)
  }, [subjectKey, mutate])
}
