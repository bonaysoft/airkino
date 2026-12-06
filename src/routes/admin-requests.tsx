import type { RequestRelease, RequestSummary } from '@shared/types/requests'
import dayjs from 'dayjs'
import { Check, LoaderCircle, Search } from 'lucide-react'
import { type FormEvent, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader, SegmentedControl } from '@/components/app-shell/page-header'
import {
  RetryRequestButton,
  requestButtonClass,
  requestButtonLight,
  requestButtonQuiet,
} from '@/components/requests/request-actions'
import { dateLocale, fulfilmentReason, requestLine, requestScope } from '@/components/requests/request-status'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import {
  type ApprovalTab,
  approvalTabFilters,
  approvalTabs,
  useApproveRequest,
  useFulfilRequest,
  useRejectRequest,
  useRequestCounts,
  useRequestReleases,
  useRequests,
} from '@/hooks/use-request-queries'
import { cn, formatBytes } from '@/lib/utils'

type Translate = (key: string, options?: Record<string, unknown>) => string

/**
 * Request approvals (admin-requests.html): requests awaiting approval, requests automatic
 * fulfilment could not satisfy (with manual release search as the override), and every request.
 */
export function AdminRequestsPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = approvalTabs.find((value) => value === searchParams.get('tab')) ?? 'pending'
  const requests = useRequests(approvalTabFilters[tab])
  const counts = useRequestCounts({ pending: approvalTabFilters.pending, attention: approvalTabFilters.attention })
  const items = requests.data?.pages.flatMap((page) => page.items) ?? []
  const [rejecting, setRejecting] = useState<RequestSummary | null>(null)
  const pickingId = searchParams.get('pick')
  const picking = items.find((item) => item.id === pickingId) ?? null

  function setParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams)
    if (value === null) params.delete(key)
    else params.set(key, value)
    setSearchParams(params)
  }

  return (
    <>
      <PageHeader
        title={t('navAdminRequests')}
        toolbar={
          <SegmentedControl
            label={t('requestsTabs')}
            value={tab}
            options={approvalTabs.map((value) => ({
              value,
              label: t(`approvalsTab_${value}`),
              count: value === 'all' ? undefined : counts[value],
            }))}
            onValueChange={(value: ApprovalTab) => setParam('tab', value === 'pending' ? null : value)}
          />
        }
      />
      <main className="mx-auto w-full min-w-0 max-w-[1180px] px-4 pt-4 pb-14 sm:px-6 lg:px-8">
        {requests.error ? (
          <p role="alert" className="text-danger text-sm">
            {requests.error instanceof Error ? requests.error.message : t('requestsLoadFailed')}
          </p>
        ) : null}
        {requests.isLoading ? <Skeleton className="h-48 rounded-[14px]" /> : null}
        {!requests.isLoading && !requests.error && items.length === 0 ? (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyTitle>{t(`approvalsEmpty_${tab}`)}</EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : null}
        {items.length > 0 ? (
          <div className="overflow-hidden rounded-[14px] bg-glass">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="text-left font-semibold text-[12px] text-ink-3">
                  <th className="w-[54px] px-[18px] py-3" />
                  <th className="px-[18px] py-3 font-semibold">{t('approvalsColumnRequest')}</th>
                  <th className="px-[18px] py-3 font-semibold">{t('approvalsColumnRequester')}</th>
                  <th className="px-[18px] py-3 font-semibold">
                    {tab === 'attention'
                      ? t('approvalsColumnReason')
                      : tab === 'all'
                        ? t('approvalsColumnStatus')
                        : null}
                  </th>
                  <th className="px-[18px] py-3" />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <ApprovalRow
                    key={item.id}
                    request={item}
                    tab={tab}
                    onReject={() => setRejecting(item)}
                    onPick={() => setParam('pick', item.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </main>
      <RejectDialog request={rejecting} onClose={() => setRejecting(null)} />
      <PickReleaseDialog request={picking} onClose={() => setParam('pick', null)} />
    </>
  )
}

function ApprovalRow({
  request,
  tab,
  onReject,
  onPick,
}: {
  request: RequestSummary
  tab: ApprovalTab
  onReject: () => void
  onPick: () => void
}) {
  const { t, i18n } = useTranslation()
  const approve = useApproveRequest()
  const scope = requestScope(request, t)
  const attention = request.stage === 'waiting' || request.stage === 'failed'
  return (
    <tr aria-label={request.title} className="border-line border-t">
      <td className="px-[18px] py-3 align-middle">
        <span
          aria-hidden="true"
          className={cn(
            'block w-9 rounded-[5px] bg-center bg-cover bg-ground-raise',
            request.kind === 'music' ? 'h-9' : 'h-[54px]',
          )}
          style={request.imageUrl ? { backgroundImage: `url("${request.imageUrl}")` } : undefined}
        />
      </td>
      <td className="px-[18px] py-3 align-middle">
        <b className="font-semibold text-ink">{request.title}</b>
        {scope ? <span className="ml-1.5 text-ink-3">{scope}</span> : null}
        {request.subscriptionId ? <span className="ml-1.5 text-ink-3">· {t('requestFollowing')}</span> : null}
        <div className="mt-[3px] text-[12px] text-ink-3">
          {dayjs(request.createdAt).locale(dateLocale(i18n.language)).fromNow()}
        </div>
      </td>
      <td className="px-[18px] py-3 align-middle">
        <span className="inline-flex items-center gap-2">
          <span
            aria-hidden="true"
            className="grid size-6 place-items-center rounded-full bg-glass-hover font-bold text-[11px] text-ink"
          >
            {request.requester.name.trim().slice(0, 1).toUpperCase()}
          </span>
          {request.requester.name}
        </span>
      </td>
      <td className="px-[18px] py-3 align-middle">
        {tab === 'attention' || (tab === 'all' && attention) ? (
          <span className="text-danger">{fulfilmentReason(request, t)}</span>
        ) : tab === 'all' ? (
          <span className="text-ink-3">{requestLine(request, t, i18n.language)}</span>
        ) : null}
      </td>
      <td className="whitespace-nowrap px-[18px] py-3 text-right align-middle">
        <span className="inline-flex items-center gap-2">
          {request.status === 'pending' ? (
            <>
              <button type="button" className={cn(requestButtonClass, requestButtonQuiet)} onClick={onReject}>
                {t('requestReject')}
              </button>
              <button
                type="button"
                className={cn(requestButtonClass, requestButtonLight)}
                disabled={approve.isPending}
                onClick={() =>
                  approve.mutate(request.id, {
                    onSuccess: () => toast.success(t('requestApproved', { title: request.title })),
                    onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
                  })
                }
              >
                {approve.isPending ? <LoaderCircle className="animate-spin" /> : <Check aria-hidden="true" />}
                {t('requestApprove')}
              </button>
            </>
          ) : null}
          {attention ? (
            <>
              <button type="button" className={cn(requestButtonClass, requestButtonQuiet)} onClick={onPick}>
                <Search aria-hidden="true" />
                {t('approvalsSearchByHand')}
              </button>
              <RetryRequestButton request={request} label={t('approvalsRetry')} />
            </>
          ) : null}
        </span>
      </td>
    </tr>
  )
}

const qualityFilters = ['all', '2160p', '1080p'] as const

/** Pick a release by hand for a request automatic fulfilment could not satisfy. */
export function PickReleaseDialog({ request, onClose }: { request: RequestSummary | null; onClose: () => void }) {
  const { t } = useTranslation()
  const releases = useRequestReleases(request?.id ?? null)
  const fulfil = useFulfilRequest()
  const [quality, setQuality] = useState<(typeof qualityFilters)[number]>('all')
  const visible = useMemo(() => {
    const items = (releases.data ?? []).filter((release) => quality === 'all' || release.quality === quality)
    return [...items].sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0))
  }, [releases.data, quality])
  // The release the rules would choose is highlighted (admin-requests.html).
  const recommended = useMemo(
    () =>
      (releases.data ?? []).filter((release) => release.accepted).sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0))[0]
        ?.id,
    [releases.data],
  )

  function pick(release: RequestRelease) {
    if (!request) return
    fulfil.mutate(
      { id: request.id, release },
      {
        onSuccess: () => {
          toast.success(t('approvalsPicked', { title: request.title }))
          onClose()
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : t('requestActionFailed')),
      },
    )
  }

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="max-h-[86vh] gap-0 overflow-hidden p-0 sm:max-w-[880px]">
        <DialogHeader className="flex-row items-center gap-3.5 border-line border-b px-[22px] py-4">
          {request?.imageUrl ? (
            <img src={request.imageUrl} alt="" className="h-[60px] w-10 rounded-md object-cover" />
          ) : null}
          <div className="min-w-0">
            <DialogTitle>{t('approvalsPickTitle', { title: request?.title ?? '' })}</DialogTitle>
            <DialogDescription>{t('approvalsPickDescription')}</DialogDescription>
          </div>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 px-[22px] pt-3.5 pb-1.5">
          <SegmentedControl
            label={t('approvalsPickQuality')}
            value={quality}
            options={qualityFilters.map((value) => ({
              value,
              label: value === 'all' ? t('all') : value === '2160p' ? '4K' : value,
            }))}
            onValueChange={setQuality}
          />
          <span className="ml-auto text-[13px] text-ink-3">{t('approvalsPickCount', { count: visible.length })}</span>
        </div>
        <div className="max-h-[56vh] overflow-y-auto px-[22px] pb-2">
          {releases.isLoading ? (
            <p className="flex items-center gap-2 py-8 text-ink-3">
              <LoaderCircle className="size-4 animate-spin" />
              {t('approvalsPickSearching')}
            </p>
          ) : null}
          {releases.error ? (
            <p role="alert" className="py-6 text-danger">
              {releases.error instanceof Error ? releases.error.message : t('requestActionFailed')}
            </p>
          ) : null}
          {releases.data && visible.length === 0 ? <p className="py-8 text-ink-3">{t('approvalsPickNone')}</p> : null}
          {visible.length > 0 ? (
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="text-left text-[12px] text-ink-3">
                  <th className="py-2.5 pr-3 font-semibold">{t('approvalsColumnRelease')}</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">{t('approvalsColumnSize')}</th>
                  <th className="py-2.5 pr-3 text-right font-semibold">{t('approvalsColumnSeeders')}</th>
                  <th className="py-2.5 pr-3 font-semibold">{t('approvalsColumnSource')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map((release) => (
                  <tr key={release.id} className="border-line border-t">
                    <td className="max-w-[440px] py-3 pr-3">
                      <div className="break-all text-[13px] text-ink">{release.title}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {releaseChips(release, t).map((chip) => (
                          <span
                            key={chip}
                            className="inline-flex h-[22px] items-center rounded-[5px] bg-glass px-1.5 font-medium text-[11.5px] text-ink-2"
                          >
                            {chip}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">
                      {release.sizeBytes === null ? '—' : formatBytes(release.sizeBytes)}
                    </td>
                    <td className="py-3 pr-3 text-right tabular-nums">{release.seeders ?? '—'}</td>
                    <td className="py-3 pr-3 text-ink-3">{release.indexer}</td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        aria-label={t('approvalsPickLabel', { title: release.title })}
                        title={release.magnetUrl ? undefined : t('approvalsPickNoMagnet')}
                        disabled={!release.magnetUrl || fulfil.isPending}
                        onClick={() => pick(release)}
                        className={cn(
                          requestButtonClass,
                          release.id === recommended ? requestButtonLight : requestButtonQuiet,
                        )}
                      >
                        {t('approvalsPick')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
        <DialogFooter className="items-center border-line border-t px-[22px] py-3.5">
          <span className="mr-auto text-[13px] text-ink-3">{t('approvalsPickFooter')}</span>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function releaseChips(release: RequestRelease, t: Translate): string[] {
  return [
    release.quality === '2160p' ? '4K' : release.quality,
    release.hdr,
    release.source,
    release.codec,
    release.browserPlayable ? t('approvalsBrowserPlayable') : null,
    release.accepted ? t('approvalsMatchesRules') : null,
  ].filter((chip): chip is string => Boolean(chip))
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
