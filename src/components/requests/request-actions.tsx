import type { RequestSummary } from '@shared/types'
import { LoaderCircle, Play, RotateCw, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  useCancelRequest,
  useCreateRequest,
  useSearchRequestNow,
  useSetRequestFollow,
  useWithdrawRequest,
} from '@/hooks/use-request-queries'
import { cn } from '@/lib/utils'
import { quotaRefusal, requestPlayHref } from './request-status'

/** The small round-cornered buttons of request rows (requests.html `.ebtn`). */
export const requestButtonClass =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-3 font-medium text-[13px] transition-colors disabled:opacity-50 [&_svg]:size-3.5'
export const requestButtonQuiet = 'bg-glass text-ink hover:bg-glass-hover'
export const requestButtonLight = 'bg-brand text-brand-ink hover:bg-brand/90'

function failed(t: (key: string) => string) {
  return (error: unknown) => toast.error(error instanceof Error ? error.message : t('requestActionFailed'))
}

export function PlayRequestLink({ request, label }: { request: RequestSummary; label?: string }) {
  const { t } = useTranslation()
  return (
    <Link to={requestPlayHref(request)} className={cn(requestButtonClass, requestButtonLight)}>
      <Play className="fill-current" aria-hidden="true" />
      {label ?? t('requestPlay')}
    </Link>
  )
}

/** Cancel a downloading request, after a dialog that names what stops (G5). */
export function CancelRequestButton({ request, children }: { request: RequestSummary; children?: ReactNode }) {
  const { t } = useTranslation()
  const cancel = useCancelRequest()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={cn(requestButtonClass, requestButtonQuiet)}
        aria-label={t('requestCancelLabel', { title: request.title })}
        onClick={() => setOpen(true)}
      >
        {children ?? (
          <>
            <X aria-hidden="true" />
            {t('requestCancel')}
          </>
        )}
      </button>
      <Dialog open={open} onOpenChange={(next) => (cancel.isPending ? null : setOpen(next))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('requestCancelTitle', { title: request.title })}</DialogTitle>
            <DialogDescription>{t('requestCancelDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={cancel.isPending} onClick={() => setOpen(false)}>
              {t('requestKeepDownloading')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={cancel.isPending}
              onClick={() =>
                cancel.mutate(request.id, {
                  onSuccess: () => {
                    setOpen(false)
                    toast.success(t('requestCancelled', { title: request.title }))
                  },
                  onError: failed(t),
                })
              }
            >
              {cancel.isPending ? <LoaderCircle className="animate-spin" /> : null}
              {t('requestCancelConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function WithdrawRequestButton({ request }: { request: RequestSummary }) {
  const { t } = useTranslation()
  const withdraw = useWithdrawRequest()
  return (
    <button
      type="button"
      className={cn(requestButtonClass, requestButtonQuiet)}
      disabled={withdraw.isPending}
      aria-label={t('requestWithdrawLabel', { title: request.title })}
      onClick={() =>
        withdraw.mutate(request.id, { onSuccess: () => toast.success(t('requestWithdrawn')), onError: failed(t) })
      }
    >
      {t('requestWithdraw')}
    </button>
  )
}

export function RetryRequestButton({ request, label }: { request: RequestSummary; label?: string }) {
  const { t } = useTranslation()
  const search = useSearchRequestNow()
  return (
    <button
      type="button"
      className={cn(requestButtonClass, requestButtonQuiet)}
      disabled={search.isPending}
      onClick={() =>
        search.mutate(request.id, { onSuccess: () => toast.success(t('requestSearching')), onError: failed(t) })
      }
    >
      {search.isPending ? <LoaderCircle className="animate-spin" /> : <RotateCw aria-hidden="true" />}
      {label ?? t('requestRetryNow')}
    </button>
  )
}

export function UnfollowButton({ request }: { request: RequestSummary }) {
  const { t } = useTranslation()
  const follow = useSetRequestFollow()
  return (
    <button
      type="button"
      className={cn(requestButtonClass, requestButtonQuiet)}
      disabled={follow.isPending}
      onClick={() =>
        follow.mutate(
          { id: request.id, follow: false },
          { onSuccess: () => toast.success(t('requestUnfollowed', { title: request.title })), onError: failed(t) },
        )
      }
    >
      {t('requestUnfollow')}
    </button>
  )
}

export function RequestAgainButton({ request }: { request: RequestSummary }) {
  const { t, i18n } = useTranslation()
  const create = useCreateRequest()
  const [refusal, setRefusal] = useState<string | null>(null)
  return (
    <span className="flex flex-col items-end gap-1.5">
      <button
        type="button"
        className={cn(requestButtonClass, requestButtonQuiet)}
        disabled={create.isPending}
        onClick={() => {
          setRefusal(null)
          create.mutate(
            { mediaKey: request.mediaKey, seasonNumber: request.seasonNumber ?? undefined },
            {
              onSuccess: () => toast.success(t('requestSubmitted', { title: request.title })),
              // A used-up weekly quota is said beside the button; other failures as before.
              onError: (error) => {
                const quota = quotaRefusal(error, t, i18n.language)
                if (quota) setRefusal(quota)
                else failed(t)(error)
              },
            },
          )
        }}
      >
        {t('requestAgain')}
      </button>
      {refusal ? (
        <span role="alert" className="max-w-[280px] text-right text-[12px] text-[#f08a7e] leading-snug">
          {refusal}
        </span>
      ) : null}
    </span>
  )
}
