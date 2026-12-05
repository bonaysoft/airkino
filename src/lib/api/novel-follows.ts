import { parseNovelMediaKey } from '@shared/novels'
import type { NovelFollow, Subscription } from '@shared/types'
import { followSubject, listSubscriptions, markSubscriptionSeen, unfollowSubject } from './subscriptions'

function toNovelFollow(follow: Subscription): NovelFollow | null {
  const novel = parseNovelMediaKey(follow.subjectKey)
  if (!novel) return null
  return {
    mediaKey: follow.subjectKey,
    platform: novel.platform,
    id: novel.id,
    title: follow.title,
    author: follow.subtitle ?? '',
    coverUrl: follow.imageUrl,
    newChapters: follow.newCount,
    endedAt: follow.endedAt,
    followedAt: follow.createdAt,
  }
}

/** The novels the member follows, those still followed first. */
export async function listNovelFollows(): Promise<NovelFollow[]> {
  return (await listSubscriptions('novel')).flatMap((follow) => toNovelFollow(follow) ?? [])
}

export async function followNovel(mediaKey: string) {
  return toNovelFollow(await followSubject(mediaKey))
}

export function unfollowNovel(mediaKey: string): Promise<void> {
  return unfollowSubject(mediaKey)
}

/** The member opened the novel: its new chapters are no longer new. */
export function markNovelSeen(mediaKey: string): Promise<void> {
  return markSubscriptionSeen(mediaKey)
}
