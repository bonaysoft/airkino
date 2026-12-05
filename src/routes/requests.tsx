import type { RequestSummary } from '@shared/types'
import { Inbox, LayoutGrid, List, Plus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { AdminBar } from '@/components/admin/admin-ui'
import {
  CancelRequestButton,
  PlayRequestLink,
  RequestAgainButton,
  RetryRequestButton,
  UnfollowButton,
  WithdrawRequestButton,
} from '@/components/requests/request-actions'
import { useRequestComposer } from '@/components/requests/request-composer'
import { followLine, isAlert, requestHref, requestLine, requestScope } from '@/components/requests/request-status'
import { FilterBar, Segments } from '@/components/title/films-chrome'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/contexts/auth'
import {
  type MyRequestTab,
  myRequestTabFilters,
  myRequestTabs,
  requestProgress,
  useRequestCounts,
  useRequests,
} from '@/hooks/use-request-queries'
import { cn } from '@/lib/utils'

type View = 'grid' | 'list'

const skeletonKeys = ['request-skeleton-1', 'request-skeleton-2', 'request-skeleton-3', 'request-skeleton-4']

/**
 * My requests (requests.html): every request the signed-in user made, across kinds, in a poster
 * or a list view. Tabs: on the way, recently added, following, not approved. Tab and view live
 * in the URL.
 */
export function RequestsPage() {
  const { t } = useTranslation()
  const { user } = useAuth()
  const { openRequestPicker } = useRequestComposer()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = myRequestTabs.find((value) => value === searchParams.get('tab')) ?? 'active'
  const view: View = searchParams.get('view') === 'list' ? 'list' : 'grid'
  const requests = useRequests(myRequestTabFilters[tab], user.id)
  const counts = useRequestCounts(myRequestTabFilters, user.id)
  const items = requests.data?.pages.flatMap((page) => page.items) ?? []
  const loadMoreRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const node = loadMoreRef.current
    if (!node) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && requests.hasNextPage && !requests.isFetchingNextPage) void requests.fetchNextPage()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [requests])

  function update(next: { tab?: MyRequestTab; view?: View }) {
    const params = new URLSearchParams(searchParams)
    const nextTab = next.tab ?? tab
    const nextView = next.view ?? view
    if (nextTab === 'active') params.delete('tab')
    else params.set('tab', nextTab)
    if (nextView === 'grid') params.delete('view')
    else params.set('view', nextView)
    setSearchParams(params)
  }

  return (
    <>
      <AdminBar title={t('navMediaRequests')} />
      <FilterBar>
        <div className="airkino-x-scroll max-w-full overflow-x-auto [&_button]:whitespace-nowrap">
          <Segments
            label={t('requestsTabs')}
            value={tab}
            options={myRequestTabs.map((value) => ({
              value,
              label: t(`requestsTab_${value}`),
              count: counts[value],
            }))}
            onChange={(value) => update({ tab: value })}
          />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openRequestPicker}
            className="inline-flex h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-brand px-3.5 font-semibold text-[14px] text-brand-ink transition-opacity hover:opacity-90"
          >
            <Plus className="size-4" aria-hidden="true" />
            {t('newRequest')}
          </button>
          <fieldset
            aria-label={t('requestsView')}
            className="inline-flex shrink-0 rounded-[10px] border-0 bg-glass p-[3px]"
          >
            {(['grid', 'list'] as const).map((value) => {
              const Icon = value === 'grid' ? LayoutGrid : List
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  aria-label={t(value === 'grid' ? 'requestsViewPosters' : 'requestsViewList')}
                  onClick={() => update({ view: value })}
                  className={cn(
                    'grid h-8 w-9 place-items-center rounded-lg text-ink-3 transition-colors',
                    view === value && 'bg-glass-hover text-ink',
                  )}
                >
                  <Icon className="size-4" aria-hidden="true" />
                </button>
              )
            })}
          </fieldset>
        </div>
      </FilterBar>
      <main className="w-full min-w-0 px-4 pt-4 pb-14 sm:px-[56px]">
        {requests.error ? (
          <p role="alert" className="text-danger text-sm">
            {requests.error instanceof Error ? requests.error.message : t('requestsLoadFailed')}
          </p>
        ) : null}
        {requests.isLoading ? <RequestsSkeleton view={view} /> : null}
        {!requests.isLoading && !requests.error && items.length === 0 ? (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>{t(`requestsEmpty_${tab}`)}</EmptyTitle>
              <EmptyDescription>{t('requestsEmptyHint')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}
        {items.length > 0 && view === 'grid' ? (
          <ul
            aria-label={t(`requestsTab_${tab}`)}
            className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-[18px] gap-y-7"
          >
            {items.map((item) => (
              <RequestPoster key={item.id} request={item} tab={tab} />
            ))}
          </ul>
        ) : null}
        {items.length > 0 && view === 'list' ? (
          <ul aria-label={t(`requestsTab_${tab}`)} className="max-w-[860px]">
            {items.map((item) => (
              <RequestRow key={item.id} request={item} tab={tab} />
            ))}
          </ul>
        ) : null}
        <div ref={loadMoreRef} className="min-h-1" />
      </main>
    </>
  )
}

function statusLine(
  request: RequestSummary,
  tab: MyRequestTab,
  t: (key: string, o?: Record<string, unknown>) => string,
  language: string,
) {
  return tab === 'following' ? followLine(request, t, language) : requestLine(request, t, language)
}

function RequestArt({ request, className }: { request: RequestSummary; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('block bg-center bg-cover bg-ground-raise', className)}
      style={request.imageUrl ? { backgroundImage: `url("${request.imageUrl}")` } : undefined}
    />
  )
}

function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <span
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('block h-[3px] rounded-sm bg-ink/12', className)}
    >
      <span className="block h-full rounded-sm bg-in-flight" style={{ width: `${value}%` }} />
    </span>
  )
}

function RequestPoster({ request, tab }: { request: RequestSummary; tab: MyRequestTab }) {
  const { t, i18n } = useTranslation()
  const scope = requestScope(request, t)
  const progress = request.stage === 'downloading' ? requestProgress(request) : null
  return (
    <li className="min-w-0">
      <Link to={requestHref(request)} className="group block min-w-0" aria-label={request.title}>
        <RequestArt
          request={request}
          className={cn(
            'overflow-hidden rounded-[10px] shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] transition-transform duration-400 ease-out-quint group-hover:-translate-y-1',
            request.kind === 'music' ? 'aspect-square' : 'aspect-[2/3]',
          )}
        />
        <b className="mt-2.5 block truncate font-semibold text-[14px] text-ink">
          {request.title}
          {scope ? ` · ${scope}` : ''}
        </b>
        <span className={cn('mt-[3px] block truncate text-[13px] text-ink-3', isAlert(request) && 'text-danger')}>
          {statusLine(request, tab, t, i18n.language)}
        </span>
        {progress !== null ? <ProgressBar value={progress} className="mt-2" /> : null}
      </Link>
    </li>
  )
}

function RequestRow({ request, tab }: { request: RequestSummary; tab: MyRequestTab }) {
  const { t, i18n } = useTranslation()
  const scope = requestScope(request, t)
  const progress = request.stage === 'downloading' ? requestProgress(request) : null
  return (
    <li
      aria-label={request.title}
      className="grid grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-4 border-line border-b py-3"
    >
      <Link to={requestHref(request)} tabIndex={-1} aria-hidden="true">
        <RequestArt
          request={request}
          className={cn('w-10 rounded-[5px]', request.kind === 'music' ? 'h-10' : 'h-[60px]')}
        />
      </Link>
      <div className="min-w-0">
        <Link to={requestHref(request)} className="block truncate font-semibold text-[15px] text-ink hover:underline">
          {request.title}
          {scope ? <span className="ml-1.5 font-medium text-[14px] text-ink-3">{scope}</span> : null}
        </Link>
        <small
          className={cn('mt-1 flex items-center gap-2.5 text-[13px] text-ink-2', isAlert(request) && 'text-danger')}
        >
          <span className="truncate">{statusLine(request, tab, t, i18n.language)}</span>
          {progress !== null ? <ProgressBar value={progress} className="w-[120px] shrink-0" /> : null}
        </small>
      </div>
      <div className="flex items-center justify-end gap-2">
        <RowActions request={request} tab={tab} />
      </div>
    </li>
  )
}

function RowActions({ request, tab }: { request: RequestSummary; tab: MyRequestTab }) {
  const { t } = useTranslation()
  if (tab === 'following') return <UnfollowButton request={request} />
  switch (request.stage) {
    case 'downloading':
      return (
        <>
          <PlayRequestLink request={request} label={t('requestPlayNow')} />
          <CancelRequestButton request={request} />
        </>
      )
    case 'completed':
      return <PlayRequestLink request={request} />
    case 'rejected':
      return <RequestAgainButton request={request} />
    case 'waiting':
    case 'failed':
      return (
        <>
          <RetryRequestButton request={request} />
          <WithdrawRequestButton request={request} />
        </>
      )
    default:
      return <WithdrawRequestButton request={request} />
  }
}

function RequestsSkeleton({ view }: { view: View }) {
  if (view === 'list') {
    return (
      <div className="grid max-w-[860px] gap-3">
        {skeletonKeys.map((key) => (
          <div key={key} className="flex items-center gap-4">
            <Skeleton className="h-[60px] w-10 rounded-[5px]" />
            <div className="grid flex-1 gap-2">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
        ))}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-x-[18px] gap-y-7">
      {skeletonKeys.map((key) => (
        <Skeleton key={key} className="aspect-[2/3] rounded-[10px]" />
      ))}
    </div>
  )
}
