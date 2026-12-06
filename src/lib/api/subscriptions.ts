import type { Subscription, SubscriptionInput, SubscriptionSubject } from '@shared/types/subscriptions'
import { apiRequest } from './client'

const path = (subjectKey: string) => `/api/subscriptions/${encodeURIComponent(subjectKey)}`

/** The member's follows of one kind, live ones first. */
export async function listSubscriptions(subject: SubscriptionSubject) {
  return (
    await apiRequest<{ items: Subscription[] }>(
      `/api/subscriptions?subject=${subject}`,
      'Failed to load what you follow.',
    )
  ).items
}

/** Follows an artist, an author or a series, or changes how it is followed. */
export function followSubject(subjectKey: string, input: SubscriptionInput = {}) {
  return apiRequest<Subscription>(path(subjectKey), 'Failed to follow.', {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

/** Stops following: the follow's requests that have not started downloading are withdrawn. */
export function unfollowSubject(subjectKey: string): Promise<void> {
  return apiRequest(path(subjectKey), 'Failed to stop following.', { method: 'DELETE' })
}

/** The member looked: the follow's new works are no longer new. */
export function markSubscriptionSeen(subjectKey: string): Promise<void> {
  return apiRequest(`${path(subjectKey)}/seen`, 'Failed to clear the new works.', { method: 'POST' })
}

/** Changes how a followed subject is followed. */
export function changeSubscription(subjectKey: string, input: SubscriptionInput) {
  return apiRequest<Subscription>(path(subjectKey), 'Failed to change the follow.', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}
