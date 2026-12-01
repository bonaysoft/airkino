import { parseTmdbMediaKey } from '@shared/media-key'
import type { RequestStatus, RequestSummary } from '@shared/types'
import dayjs from 'dayjs'
import 'dayjs/locale/zh-cn'
import relativeTime from 'dayjs/plugin/relativeTime'
import { Inbox, LoaderCircle, Plus, Search } from 'lucide-react'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  PageHeader,
  PageHeaderCount,
  SegmentedControl,
  ToolbarDivider,
  ToolbarSpacer,
} from '@/components/app-shell/page-header'
import { useRequestComposer } from '@/components/requests/request-composer'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/contexts/auth'
import {
  type RequestStatusFilter,
  requestStatusFilters,
  useApproveRequest,
  useRejectRequest,
  useRequestCounts,
  useRequests,
  useWithdrawRequest,
} from '@/hooks/use-request-queries'
import { cn } from '@/lib/utils'

dayjs.extend(relativeTime)

type Scope = 'all' | 'mine'
type Translate = (key: string, options?: Record<string, unknown>) => string

const skeletonKeys = ['request-skeleton-1', 'request-skeleton-2', 'request-skeleton-3']

export function RequestsPage() {
  const { t } = useTranslation()
  const { user, isAdmin } = useAuth()
  const { openRequestPicker } = useRequestComposer()
  const [searchParams, setSearchParams] = useSearchParams()
  const status = requestStatusFilters.find((value) => value === searchParams.get('status')) ?? 'pending'
  const scope: Scope = isAdmin && searchParams.get('scope') !== 'mine' ? 'all' : 'mine'
  // Non-administrators are always scoped to themselves by the server.
  const requestedByUserId = isAdmin && scope === 'mine' ? user.id : undefined
  const requests = useRequests(status, requestedByUserId)
  const counts = useRequestCounts(requestedByUserId)
  const items = requests.data?.pages.flatMap((page) => page.items) ?? []
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  const [rejecting, setRejecting] = useState<RequestSummary | null>(null)

  useEffect(() => {
    const node = loadMoreRef.current
    if (!node) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && requests.hasNextPage && !requests.isFetchingNextPage) {
        void requests.fetchNextPage()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [requests])

  function updateParams(next: { status?: RequestStatusFilter; scope?: Scope }) {
    const params = new URLSearchParams(searchParams)
    const nextStatus = next.status ?? status
    const nextScope = next.scope ?? scope
    if (nextStatus === 'pending') params.delete('status')
    else params.set('status', nextStatus)
    if (nextScope === 'mine' && isAdmin) params.set('scope', 'mine')
    else params.delete('scope')
    setSearchParams(params)
  }

  return (
    <>
      <PageHeader
        title={t('requests')}
        meta={
          counts.pending === undefined ? null : (
            <PageHeaderCount>{t('requestsPendingCount', { count: counts.pending })}</PageHeaderCount>
          )
        }
        toolbar={
          <>
            <SegmentedControl
              label={t('status')}
              value={status}
              options={requestStatusFilters.map((value) => ({
                value,
                label: value === 'all' ? t('all') : requestStatusLabel(value, t),
                count: counts[value],
              }))}
              onValueChange={(value) => updateParams({ status: value })}
            />
            {isAdmin ? (
              <>
                <ToolbarDivider />
                <SegmentedControl
                  label={t('requestsScope')}
                  value={scope}
                  options={[
                    { value: 'all', label: t('requestsAllUsers') },
                    { value: 'mine', label: t('requestsMine') },
                  ]}
                  onValueChange={(value) => updateParams({ scope: value })}
                />
              </>
            ) : null}
            <ToolbarSpacer />
            <Button type="button" className="h-[34px] shrink-0 rounded-[10px]" onClick={openRequestPicker}>
              <Plus data-icon="inline-start" />
              {t('newRequest')}
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full min-w-0 max-w-[1680px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
        {requests.error ? (
          <Card className="border-destructive/30 bg-destructive/5 p-5 text-destructive">
            {requests.error instanceof Error ? requests.error.message : t('requestsLoadFailed')}
          </Card>
        ) : null}
        {requests.isLoading ? <RequestsSkeleton /> : null}
        {!requests.isLoading && !requests.error && items.length === 0 ? (
          <Empty className="rounded-2xl border bg-card py-12">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>{t('requestsEmpty')}</EmptyTitle>
              <EmptyDescription>{t('requestsEmptyDescription')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {items.length > 0 ? (
          <ul aria-label={t('requests')} className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
            {items.map((item) => (
              <RequestRow
                key={item.id}
                request={item}
                isAdmin={isAdmin}
                isOwn={item.requester.id === user.id}
                onReject={() => setRejecting(item)}
              />
            ))}
          </ul>
        ) : null}
        <div ref={loadMoreRef} className="min-h-1" />
        {requests.isFetchingNextPage ? <RequestsSkeleton /> : null}
      </main>
      <RejectDialog request={rejecting} onClose={() => setRejecting(null)} />
    </>
  )
}

function RequestRow({
  request,
  isAdmin,
  isOwn,
  onReject,
}: {
  request: RequestSummary
  isAdmin: boolean
  isOwn: boolean
  onReject: () => void
}) {
  const { t, i18n } = useTranslation()
  return (
    <li
      aria-label={request.title}
      className="grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 border-t px-4 py-3 first:border-t-0 hover:bg-muted/30 sm:px-[18px] md:grid-cols-[40px_minmax(0,1.4fr)_minmax(0,1fr)_88px_minmax(200px,1fr)]"
    >
      <span
        aria-hidden="true"
        className={cn(
          'w-10 rounded-lg bg-muted bg-center bg-cover ring-1 ring-foreground/5',
          request.kind === 'music' ? 'h-10' : 'h-[58px]',
        )}
        style={request.imageUrl ? { backgroundImage: `url("${request.imageUrl}")` } : undefined}
      />
      <div className="min-w-0">
        <p className="truncate font-semibold text-[14.5px]">{request.title}</p>
        <p className="truncate text-[12.5px] text-muted-foreground">{requestItemMeta(request, t)}</p>
      </div>
      <div className="col-start-2 flex min-w-0 items-center gap-2.5 text-[13.5px] md:col-start-auto">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary font-bold text-[11px] text-primary-foreground"
        >
          {initials(request.requester.name)}
        </span>
        <span className="min-w-0">
          <span className="block truncate">{request.requester.name}</span>
          <time dateTime={request.createdAt} className="block text-muted-foreground text-xs">
            {dayjs(request.createdAt)
              .locale(i18n.language.toLowerCase().startsWith('zh') ? 'zh-cn' : 'en')
              .fromNow()}
          </time>
        </span>
      </div>
      <div className="col-start-2 flex flex-wrap items-center justify-between gap-3 md:col-span-2 md:col-start-auto md:grid md:grid-cols-[88px_minmax(200px,1fr)]">
        <RequestStatusBadge status={request.status} />
        <div className="flex min-w-0 items-center justify-end gap-2">
          <RequestActions request={request} isAdmin={isAdmin} isOwn={isOwn} onReject={onReject} />
        </div>
      </div>
    </li>
  )
}

function RequestActions({
  request,
  isAdmin,
  isOwn,
  onReject,
}: {
  request: RequestSummary
  isAdmin: boolean
  isOwn: boolean
  onReject: () => void
}) {
  const { t } = useTranslation()
  const approve = useApproveRequest()
  const withdraw = useWithdrawRequest()

  if (request.status === 'pending') {
    if (isAdmin) {
      return (
        <>
          <Button
            type="button"
            size="sm"
            className="h-8 rounded-[9px] px-3.5"
            disabled={approve.isPending}
            onClick={() =>
              approve.mutate(request.id, {
                onSuccess: () => toast.success(t('requestApproved', { title: request.title })),
                onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
              })
            }
          >
            {approve.isPending ? <LoaderCircle className="animate-spin" /> : null}
            {t('requestApprove')}
          </Button>
          <Button type="button" variant="outline" size="sm" className="h-8 rounded-[9px] px-3.5" onClick={onReject}>
            {t('requestReject')}
          </Button>
        </>
      )
    }
    if (isOwn) {
      return (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 rounded-[9px] px-3.5"
          disabled={withdraw.isPending}
          onClick={() =>
            withdraw.mutate(request.id, {
              onSuccess: () => toast.success(t('requestWithdrawn')),
              onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
            })
          }
        >
          {t('requestWithdraw')}
        </Button>
      )
    }
    return null
  }
  if (request.status === 'rejected') {
    return request.rejectionReason ? (
      <span className="min-w-0 text-right text-[13px] text-muted-foreground">{request.rejectionReason}</span>
    ) : null
  }
  if (request.status === 'completed') {
    return <span className="text-right text-[13px] text-muted-foreground">{t('requestDownloaded')}</span>
  }
  const download = request.download
  const downloadFailed = download?.status === 'failed' || download?.status === 'canceled'
  return (
    <>
      {download ? (
        <span className={cn('text-right text-[13px] text-muted-foreground', downloadFailed && 'text-destructive')}>
          {downloadProgressLabel(download, t)}
        </span>
      ) : (
        <span className="text-right text-[13px] text-muted-foreground">{t('requestAwaitingDownload')}</span>
      )}
      {isAdmin && (!download || downloadFailed) ? (
        <Link
          to={releaseSearchPath(request)}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'h-8 shrink-0 rounded-[9px] px-3')}
        >
          <Search data-icon="inline-start" />
          {t('requestFindRelease')}
        </Link>
      ) : null}
    </>
  )
}

function RejectDialog({ request, onClose }: { request: RequestSummary | null; onClose: () => void }) {
  const { t } = useTranslation()
  const reject = useRejectRequest()
  const [reason, setReason] = useState('')

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!request) return
    reject.mutate(
      { id: request.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t('requestRejected', { title: request.title }))
          setReason('')
          onClose()
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
      },
    )
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t('requestRejectTitle')}</DialogTitle>
            <DialogDescription>{request?.title}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="request-rejection-reason">{t('requestRejectReason')}</Label>
            <Textarea
              id="request-rejection-reason"
              value={reason}
              maxLength={500}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('requestRejectReasonPlaceholder')}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={reject.isPending}>
              {reject.isPending ? <LoaderCircle className="animate-spin" /> : null}
              {t('requestReject')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RequestStatusBadge({ status }: { status: RequestStatus }) {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'justify-self-start rounded-full px-2.5 py-[3px] font-semibold text-xs',
        status === 'pending' && 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
        status === 'approved' && 'bg-primary/12 text-primary',
        status === 'completed' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        status === 'rejected' && 'bg-muted text-muted-foreground',
      )}
    >
      {requestStatusLabel(status, t)}
    </span>
  )
}

function RequestsSkeleton() {
  return (
    <div className="grid gap-px overflow-hidden rounded-2xl bg-border ring-1 ring-border">
      {skeletonKeys.map((key) => (
        <div key={key} className="flex items-center gap-4 bg-card px-[18px] py-3">
          <Skeleton className="h-[58px] w-10 rounded-lg" />
          <div className="grid flex-1 gap-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function requestStatusLabel(status: RequestStatus, t: Translate) {
  return t(
    {
      pending: 'requestStatusPending',
      approved: 'requestStatusApproved',
      completed: 'requestStatusCompleted',
      rejected: 'requestStatusRejected',
    }[status],
  )
}

function requestItemMeta(request: RequestSummary, t: Translate) {
  const kind = { movie: t('movie'), tv: t('tv'), book: t('requestKindBook'), music: t('requestKindAlbum') }[
    request.kind
  ]
  const detail =
    request.kind === 'tv' && request.seasonNumber !== null
      ? t('requestSeasonNumber', { number: request.seasonNumber })
      : request.year
  return [kind, detail].filter(Boolean).join(' · ')
}

function downloadProgressLabel(download: NonNullable<RequestSummary['download']>, t: Translate) {
  if (download.status === 'failed' || download.status === 'canceled') return t('requestDownloadFailed')
  if (download.status === 'completed') return t('requestDownloaded')
  if (download.totalBytes && download.totalBytes > 0) {
    const percent = Math.min(100, Math.floor((download.downloadedBytes / download.totalBytes) * 100))
    return t('requestDownloading', { percent })
  }
  return t('requestDownloadStarted')
}

/** Where an administrator finds a release for this request; the download it starts fulfils the request. */
export function releaseSearchPath(request: Pick<RequestSummary, 'id' | 'kind' | 'mediaKey' | 'seasonNumber'>) {
  const season = request.seasonNumber === null ? '' : `&season=${request.seasonNumber}`
  const query = `?request=${encodeURIComponent(request.id)}${season}`
  const key = encodeURIComponent(request.mediaKey)
  if (request.kind === 'movie' || request.kind === 'tv') {
    const tmdbId = parseTmdbMediaKey(request.mediaKey)?.tmdbId
    return `/${request.kind === 'movie' ? 'movies' : 'series'}/${tmdbId}/releases${query}`
  }
  if (request.kind === 'book') return `/books/${key}/releases/ebook${query}`
  return `/music/${key}/releases${query}`
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const letters = parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : (parts[0] ?? '?').slice(0, 2)
  return letters.toUpperCase()
}
