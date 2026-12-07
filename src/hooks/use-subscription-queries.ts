import type { Subscription, SubscriptionInput, SubscriptionSubject } from '@shared/types/subscriptions'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { changeSubscription, followSubject, listSubscriptions, markSubscriptionSeen, unfollowSubject } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

export function useSubscriptions(subject: SubscriptionSubject, enabled = true) {
  return useQuery({
    queryKey: queryKeys.subscriptions(subject),
    queryFn: () => listSubscriptions(subject),
    enabled,
  })
}

export function useSubscriptionOf(
  subject: SubscriptionSubject,
  subjectKey: string | null,
  enabled = true,
): Subscription | null | undefined {
  const follows = useSubscriptions(subject, enabled && subjectKey !== null)
  if (!follows.data) return undefined
  return follows.data.find((follow) => follow.subjectKey === subjectKey) ?? null
}

function useSubscriptionMutation<T, R>(mutationFn: (input: T) => Promise<R>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['subscriptions'] }),
        client.invalidateQueries({ queryKey: ['music', 'drive', 'page'] }),
        client.invalidateQueries({ queryKey: queryKeys.requests.root }),
        client.invalidateQueries({ queryKey: queryKeys.availability.root }),
      ]),
  })
}

export function useFollow() {
  return useSubscriptionMutation((input: { subjectKey: string } & SubscriptionInput) => {
    const { subjectKey, ...settings } = input
    return followSubject(subjectKey, settings)
  })
}

export function useChangeFollow() {
  return useSubscriptionMutation((input: { subjectKey: string } & SubscriptionInput) => {
    const { subjectKey, ...settings } = input
    return changeSubscription(subjectKey, settings)
  })
}

export function useUnfollow() {
  return useSubscriptionMutation((subjectKey: string) => unfollowSubject(subjectKey))
}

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
