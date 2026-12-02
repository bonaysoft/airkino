import type { RequestKind } from '@shared/types'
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
}

interface RequestComposerValue {
  requestItem: (target: RequestTarget) => void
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

  const submit = useCallback(
    (target: RequestTarget) => {
      create.mutate(
        { mediaKey: target.mediaKey, seasonNumber: target.seasonNumber },
        {
          onSuccess: () => toast.success(t('requestSubmitted', { title: target.title })),
          onError: (error) =>
            toast.error(
              quotaRefusal(error, t, i18n.language) ??
                (error instanceof ApiError && error.status === 409
                  ? t('requestAlreadyOpen')
                  : error instanceof Error
                    ? error.message
                    : t('requestSubmitFailed')),
            ),
        },
      )
    },
    [create, t, i18n.language],
  )

  const requestItem = useCallback(
    (target: RequestTarget) => {
      if (target.kind === 'tv' && target.seasonNumber === undefined) {
        setSeriesTarget(target)
        return
      }
      submit(target)
    },
    [submit],
  )

  const openRequestPicker = useCallback(() => openPicker({ onPick: requestItem }), [openPicker, requestItem])

  const value = useMemo(
    () => ({ requestItem, openRequestPicker, pending: create.isPending }),
    [requestItem, openRequestPicker, create.isPending],
  )

  return (
    <RequestComposerContext.Provider value={value}>
      {children}
      <GetSeriesDialog target={seriesTarget} onClose={() => setSeriesTarget(null)} />
    </RequestComposerContext.Provider>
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
