import type { NovelFollow } from '@shared/types'
import { apiRequest } from './client'

const path = (mediaKey: string) => `/api/novel-follows/${encodeURIComponent(mediaKey)}`

/** The novels the member follows, those still followed first. */
export async function listNovelFollows() {
  return (await apiRequest<{ items: NovelFollow[] }>('/api/novel-follows', 'Failed to load the novels you follow.'))
    .items
}

export function followNovel(mediaKey: string) {
  return apiRequest<NovelFollow>(path(mediaKey), 'Failed to follow the novel.', { method: 'PUT' })
}

export function unfollowNovel(mediaKey: string): Promise<void> {
  return apiRequest(path(mediaKey), 'Failed to stop following the novel.', { method: 'DELETE' })
}

/** The member opened the novel: its new chapters are no longer new. */
export function markNovelSeen(mediaKey: string): Promise<void> {
  return apiRequest(`${path(mediaKey)}/seen`, 'Failed to clear the new chapters.', { method: 'POST' })
}
