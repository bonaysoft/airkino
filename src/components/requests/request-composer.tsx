import type { ArtistFollowScope, AuthorFollowFormat, BookFormat, RequestKind } from '@shared/types'
import { Inbox, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useGlobalSearchPalette } from '@/components/app-shell/global-search'
import { GetSeriesDialog } from '@/components/requests/get-series-dialog'
import { Button } from '@/components/ui/button'
import { useCreateRequest } from '@/hooks/use-request-queries'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { quotaRefusal } from './request-status'

/** Something a user can ask for. A series without a season opens Get it's season picker first. */
export interface RequestTarget {
  mediaKey: string
  kind: RequestKind
  title: string
  seasonNumber?: number
  /** A book: the format to get (an ebook when left out). */
  bookFormat?: BookFormat
  /** An artist or an author: follow them, from the follow day on (`new`) or with everything earlier too (`all`). */
  follow?: boolean
  followScope?: ArtistFollowScope
  /** An author: the formats each of their books is got in. */
  followFormat?: AuthorFollowFormat
}

interface RequestComposerValue {
  /**
   * Requests a target. With `inline`, a refusal for the member's weekly quota is kept for the
   * control that made it to show (see `refusalFor`) instead of a toast.
   */
  requestItem: (target: RequestTarget, options?: { inline?: boolean; onSuccess?: () => void }) => void
  /** Why the last inline request for this target was refused for the weekly quota, if it was. */
  refusalFor: (target: Pick<RequestTarget, 'mediaKey' | 'seasonNumber' | 'bookFormat'>) => string | null
  /** Opens the search palette to pick what to request. */
  openRequestPicker: () => void
  pending: boolean
}

const RequestComposerContext = createContext<RequestComposerValue | null>(null)

export function RequestComposerProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation()
  const { openPicker } = useGlobalSearchPalette()
  const create = useCreateRequest()
  const [seriesTarget, setSeriesTarget] = useState<RequestTarget | null>(null)
  const [refusal, setRefusal] = useState<{ key: string; message: string } | null>(null)

  const submit = useCallback(
    (target: RequestTarget, inline: boolean, onSuccess?: () => void) => {
      setRefusal(null)
      create.mutate(
        {
          mediaKey: target.mediaKey,
          seasonNumber: target.seasonNumber,
          bookFormat: target.bookFormat,
          follow: target.follow,
          followScope: target.followScope,
          followFormat: target.followFormat,
        },
        {
          onSuccess: () => {
            toast.success(t('requestSubmitted', { title: target.title }))
            onSuccess?.()
          },
          onError: (error) => {
            const quota = quotaRefusal(error, t, i18n.language)
            if (quota && inline) {
              setRefusal({ key: targetKey(target), message: quota })
              return
            }
            toast.error(
              quota ??
                (error instanceof ApiError && error.status === 409
                  ? t('requestAlreadyOpen')
                  : error instanceof Error
                    ? error.message
                    : t('requestSubmitFailed')),
            )
          },
        },
      )
    },
    [create, t, i18n.language],
  )

  const requestItem = useCallback(
    (target: RequestTarget, options?: { inline?: boolean; onSuccess?: () => void }) => {
      if (target.kind === 'tv' && target.seasonNumber === undefined) {
        setSeriesTarget(target)
        return
      }
      submit(target, Boolean(options?.inline), options?.onSuccess)
    },
    [submit],
  )

  const refusalFor = useCallback(
    (target: Pick<RequestTarget, 'mediaKey' | 'seasonNumber' | 'bookFormat'>) =>
      refusal && refusal.key === targetKey(target) ? refusal.message : null,
    [refusal],
  )

  const openRequestPicker = useCallback(
    () => openPicker({ onPick: (target: RequestTarget) => requestItem(target) }),
    [openPicker, requestItem],
  )

  const value = useMemo(
    () => ({ requestItem, refusalFor, openRequestPicker, pending: create.isPending }),
    [requestItem, refusalFor, openRequestPicker, create.isPending],
  )

  return (
    <RequestComposerContext.Provider value={value}>
      {children}
      <GetSeriesDialog target={seriesTarget} onClose={() => setSeriesTarget(null)} />
    </RequestComposerContext.Provider>
  )
}

function targetKey(target: Pick<RequestTarget, 'mediaKey' | 'seasonNumber' | 'bookFormat'>): string {
  return `${target.mediaKey}#${target.seasonNumber ?? ''}#${target.bookFormat ?? ''}`
}

/** A refusal shown beside the control that made the request (UX.md: errors appear where the user acted). */
export function RequestRefusal({ message, className }: { message: string | null; className?: string }) {
  if (!message) return null
  return (
    <p role="alert" className={cn('text-[13px] text-danger leading-snug', className)}>
      {message}
    </p>
  )
}

export function useRequestComposer() {
  const context = useContext(RequestComposerContext)
  if (!context) throw new Error('RequestComposerProvider is missing.')
  return context
}

/** The "Request" action on a detail page. */
export function RequestButton({
  target,
  className,
  variant = 'outline',
}: {
  target: RequestTarget
  className?: string
  variant?: 'outline' | 'secondary'
}) {
  const { t } = useTranslation()
  const { requestItem, pending } = useRequestComposer()
  return (
    <Button
      type="button"
      variant={variant}
      size="lg"
      className={cn('rounded-full', className)}
      disabled={pending}
      onClick={() => requestItem(target)}
    >
      {pending ? (
        <LoaderCircle data-icon="inline-start" className="animate-spin" />
      ) : (
        <Inbox data-icon="inline-start" />
      )}
      {target.kind === 'tv' && target.seasonNumber !== undefined ? t('requestSeason') : t('request')}
    </Button>
  )
}
