import type { RequestSummary } from '@shared/types/requests'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { CancelRequestButton, PlayRequestLink, RetryRequestButton } from '@/components/requests/request-actions'
import { requestHref, requestLine, requestScope, retryLabel } from '@/components/requests/request-status'
import { useAuth } from '@/contexts/auth'
import { useRunningDownloadCount } from '@/hooks/use-download-task-queries'
import { requestProgress, useActivityRequests } from '@/hooks/use-request-queries'
import { usePageTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'

const pollIntervalMs = 15_000
const queuedDownloads = new Set(['queued', 'submitting', 'submitted', 'submissionUnknown'])

/**
 * The top bar's Activity pill (DESIGN.md, Top bar): an amber dot and how many downloads are in
 * flight. It appears only while something is in flight or needs attention, and opens the
 * activity panel (downloads with progress, Play now and Cancel; queued items; items that need
 * attention), which links to My requests. It polls only while a running download needs it and the live connection is down.
 */
export function ActivityIndicator({ className }: { className?: string }) {
  const { t } = useTranslation()
  // The pill can sit on a dark artwork stage; its panel follows the page.
  const pageTheme = usePageTheme()
  const { user } = useAuth()
  const running = useRunningDownloadCount(pollIntervalMs)
  const activity = useActivityRequests(user.id)
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const requests = activity.data?.items ?? []
  const inFlight = requests.filter((request) => request.stage === 'downloading')
  const attention = requests.filter((request) => request.stage === 'waiting' || request.stage === 'failed')
  const downloading = Math.max(running, inFlight.length)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false)
        return
      }
      const target = event.target as Element | null
      // A dialog opened from the panel (Cancel) renders outside it; clicks there keep the panel.
      if (target?.closest?.('[role="dialog"]')) return
      if (rootRef.current && !rootRef.current.contains(target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (downloading === 0 && attention.length === 0) return null

  const label =
    downloading > 0
      ? t('activityDownloading', { count: downloading })
      : t('activityAttention', { count: attention.length })
  return (
    <div ref={rootRef} className={cn('relative shrink-0', className)}>
      <button
        type="button"
        aria-label={t('activityLabel', { label })}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-[38px] items-center gap-2.5 rounded-full border border-line bg-ground/45 px-3.5 font-medium text-[14px] text-ink backdrop-blur-[12px] transition-colors hover:bg-ground/60"
      >
        <span
          className={cn(
            'size-2 rounded-full',
            downloading > 0
              ? 'bg-in-flight shadow-[0_0_0_3px_color-mix(in_srgb,var(--in-flight)_20%,transparent)]'
              : 'bg-danger',
          )}
          aria-hidden="true"
        />
        <span className="tabular-nums">{label}</span>
      </button>
      {open ? (
        <section
          id={panelId}
          data-theme={pageTheme}
          aria-label={t('activity')}
          className="absolute top-[calc(100%+10px)] right-0 z-50 w-[440px] max-w-[calc(100vw-32px)] rounded-[14px] border border-line bg-ground-raise p-2 shadow-[0_24px_60px_color-mix(in_srgb,var(--shadow)_55%,transparent)]"
        >
          <h2 className="px-3 pt-2.5 pb-1.5 font-bold text-[13px] text-ink-2">{t('activity')}</h2>
          {inFlight.length === 0 && attention.length === 0 ? (
            <p className="px-3 py-2 text-[13px] text-ink-3">
              {activity.isLoading ? t('activityLoading') : t('activityNothing')}
            </p>
          ) : null}
          {inFlight.map((request) => (
            <ActivityRow key={request.id} request={request} onNavigate={() => setOpen(false)} />
          ))}
          {attention.length > 0 ? (
            <>
              <h3 className="mt-1 border-line border-t px-3 pt-2.5 pb-1.5 font-bold text-[13px] text-ink-2">
                {t('activityNeedsAttention')}
              </h3>
              {attention.map((request) => (
                <ActivityRow key={request.id} request={request} onNavigate={() => setOpen(false)} />
              ))}
            </>
          ) : null}
          <Link
            to="/requests"
            onClick={() => setOpen(false)}
            className="mt-1 block rounded-[10px] px-3 py-2.5 text-center font-medium text-[13px] text-ink-2 hover:bg-glass"
          >
            {t('activityMyRequests')}
          </Link>
        </section>
      ) : null}
    </div>
  )
}

function ActivityRow({ request, onNavigate }: { request: RequestSummary; onNavigate: () => void }) {
  const { t, i18n } = useTranslation()
  const scope = requestScope(request, t)
  const progress = request.stage === 'downloading' ? requestProgress(request) : null
  const queued = request.download && queuedDownloads.has(request.download.status) && !progress
  const sub =
    request.stage === 'waiting'
      ? [requestLine(request, t, i18n.language), retryLabel(request.nextSearchAt, t)].filter(Boolean).join(' · ')
      : queued
        ? t('activityQueued')
        : requestLine(request, t, i18n.language)
  return (
    <div className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 rounded-[10px] px-3 py-2 hover:bg-glass">
      <Link to={requestHref(request)} onClick={onNavigate} tabIndex={-1} aria-hidden="true">
        <span
          className="block h-[54px] w-9 rounded-[5px] bg-center bg-cover bg-ground"
          style={request.imageUrl ? { backgroundImage: `url("${request.imageUrl}")` } : undefined}
        />
      </Link>
      <div className="min-w-0">
        <Link
          to={requestHref(request)}
          onClick={onNavigate}
          className="block truncate font-semibold text-[14px] text-ink"
        >
          {request.title}
          {scope ? <span className="ml-1.5 font-medium text-[13px] text-ink-3">{scope}</span> : null}
        </Link>
        <small className={cn('block truncate text-[12.5px] text-ink-3', request.stage === 'failed' && 'text-danger')}>
          {sub}
        </small>
        {progress !== null ? (
          <span className="mt-1.5 block h-[3px] rounded-sm bg-ink/12">
            <span className="block h-full rounded-sm bg-in-flight" style={{ width: `${progress}%` }} />
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1.5">
        {request.stage === 'downloading' ? (
          <>
            <PlayRequestLink request={request} label={t('requestPlayNow')} />
            <CancelRequestButton request={request} />
          </>
        ) : (
          <RetryRequestButton request={request} />
        )}
      </div>
    </div>
  )
}
