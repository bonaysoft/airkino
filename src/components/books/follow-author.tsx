import type { Subscription } from '@shared/types'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useSubscriptions, useUnfollow } from '@/hooks/use-subscription-queries'

/** The member's author follows (Books › Saved › Authors). */
export function useFollowedAuthors(enabled = true) {
  return useSubscriptions('author', enabled)
}

/** Stops following an author: the requests the follow made that are not downloading are withdrawn. */
export function useUnfollowAuthor() {
  const { t } = useTranslation()
  const unfollow = useUnfollow()
  return {
    pending: unfollow.isPending,
    unfollow: (follow: Pick<Subscription, 'subjectKey' | 'title'>) =>
      unfollow.mutate(follow.subjectKey, {
        onSuccess: () => toast.success(t('bookAuthorUnfollowed', { name: follow.title })),
        onError: (error) => toast.error(error instanceof Error ? error.message : t('requestSubmitFailed')),
      }),
  }
}

/** What a follow gets, in a line: `New books · Ebook`. */
export function followLine(follow: Pick<Subscription, 'scope' | 'bookFormats'>, t: (key: string) => string) {
  return [
    t(follow.scope === 'all' ? 'bookFollowScopeAll' : 'bookFollowScopeNew'),
    t(`bookFollowFormat_${follow.bookFormats ?? 'ebook'}`),
  ].join(' · ')
}
