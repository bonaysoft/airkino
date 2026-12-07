import type { Subscription, SubscriptionInput, SubscriptionSubject } from '@shared/types/subscriptions'
import { apiRequest, mergePatch } from './client'

const path = (subjectKey: string) => `/api/subscriptions/${encodeURIComponent(subjectKey)}`

export async function listSubscriptions(subject: SubscriptionSubject) {
  return (
    await apiRequest<{ items: Subscription[] }>(
      `/api/subscriptions?subject=${subject}`,
      'Failed to load what you follow.',
    )
  ).items
}

export function followSubject(subjectKey: string, input: SubscriptionInput = {}) {
  return apiRequest<Subscription>(path(subjectKey), 'Failed to follow.', {
    method: 'PUT',
    body: JSON.stringify(input),
  })
}

export function unfollowSubject(subjectKey: string): Promise<void> {
  return apiRequest(path(subjectKey), 'Failed to stop following.', { method: 'DELETE' })
}

export function markSubscriptionSeen(subjectKey: string): Promise<void> {
  return apiRequest(`${path(subjectKey)}/seen-marker`, 'Failed to clear the new works.', { method: 'PUT' })
}

export function changeSubscription(subjectKey: string, input: SubscriptionInput) {
  return apiRequest<Subscription>(path(subjectKey), 'Failed to change the follow.', mergePatch(input))
}
