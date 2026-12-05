import type { RequestSummary } from '@shared/types'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuth } from '@/contexts/auth'
import { useRequests, useWithdrawRequest } from '@/hooks/use-request-queries'

/** The member's live author follows (Books › Saved › Authors and each author page). */
export function useFollowedAuthors(enabled = true) {
  const { user } = useAuth()
  return useRequests({ group: 'authors' }, user.id, enabled)
}

/** Stops following an author: their follow request is withdrawn. */
export function useUnfollowAuthor() {
  const { t } = useTranslation()
  const withdraw = useWithdrawRequest()
  return {
    pending: withdraw.isPending,
    unfollow: (follow: Pick<RequestSummary, 'id' | 'title'>) =>
      withdraw.mutate(follow.id, {
        onSuccess: () => toast.success(t('bookAuthorUnfollowed', { name: follow.title })),
        onError: (error) => toast.error(error instanceof Error ? error.message : t('requestSubmitFailed')),
      }),
  }
}

/** What a follow gets, in a line: `New books · Ebook`. */
export function followLine(follow: Pick<RequestSummary, 'followScope' | 'followFormat'>, t: (key: string) => string) {
  return [
    t(follow.followScope === 'all' ? 'bookFollowScopeAll' : 'bookFollowScopeNew'),
    t(`bookFollowFormat_${follow.followFormat ?? 'ebook'}`),
  ].join(' · ')
}
