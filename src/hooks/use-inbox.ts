import type { NotificationLanguage } from '@shared/types/notifications'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { listInboxMessages, markInboxMessageRead, markInboxRead } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'

/** The language the inbox is written in: the interface's. */
export function inboxLanguage(language: string): NotificationLanguage {
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/**
 * The member's inbox, newest first, a page at a time. A pushed `inbox.changed` reads it again
 * (src/lib/live.ts), and so does coming back to the window.
 */
export function useInbox() {
  const { i18n } = useTranslation()
  const language = inboxLanguage(i18n.language)
  return useInfiniteQuery({
    queryKey: [...queryKeys.inbox, language],
    queryFn: ({ pageParam }) => listInboxMessages({ before: pageParam, language }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchOnWindowFocus: true,
  })
}

export function useInboxActions() {
  const queryClient = useQueryClient()
  const onSettled = () => queryClient.invalidateQueries({ queryKey: queryKeys.inbox })
  return {
    markRead: useMutation({ mutationFn: markInboxMessageRead, onSettled }),
    markAllRead: useMutation({ mutationFn: markInboxRead, onSettled }),
  }
}
