import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useRunningDownloadCount } from '@/hooks/use-download-task-queries'
import { cn } from '@/lib/utils'

const pollIntervalMs = 15_000

/**
 * The top bar's Activity pill (DESIGN.md, Top bar): an amber dot and how many downloads are in
 * flight. It appears only while something is in flight, and opens the downloads. It polls only
 * while a running download still needs it.
 */
export function ActivityIndicator({ className }: { className?: string }) {
  const { t } = useTranslation()
  const count = useRunningDownloadCount(pollIntervalMs)
  if (count === 0) return null

  const label = t('activityDownloading', { count })
  return (
    <Link
      to="/downloads"
      aria-label={t('activityLabel', { label })}
      className={cn(
        'inline-flex h-[38px] shrink-0 items-center gap-2.5 rounded-full border border-line bg-[rgba(12,11,10,.45)] px-3.5 font-medium text-[14px] text-ink backdrop-blur-[12px] transition-colors hover:bg-[rgba(12,11,10,.6)]',
        className,
      )}
    >
      <span className="size-2 rounded-full bg-in-flight shadow-[0_0_0_3px_rgba(217,180,106,.2)]" aria-hidden="true" />
      <span className="tabular-nums">{label}</span>
    </Link>
  )
}
