import { parseTmdbMediaKey } from '@shared/media-key'
import type { RequestKind } from '@shared/types'
import { Inbox, LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'
import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useGlobalSearchPalette } from '@/components/app-shell/global-search'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useMediaDetails } from '@/hooks/use-media-queries'
import { useCreateRequest } from '@/hooks/use-request-queries'
import { getTmdbLanguage } from '@/i18n'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'

/** Something a user can ask for. A series without a season asks which season first. */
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
  const { t } = useTranslation()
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
              error instanceof ApiError && error.status === 409
                ? t('requestAlreadyOpen')
                : error instanceof Error
                  ? error.message
                  : t('requestSubmitFailed'),
            ),
        },
      )
    },
    [create, t],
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
      <SeasonPickerDialog
        target={seriesTarget}
        onClose={() => setSeriesTarget(null)}
        onPick={(seasonNumber) => {
          if (!seriesTarget) return
          setSeriesTarget(null)
          submit({ ...seriesTarget, seasonNumber })
        }}
      />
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

function SeasonPickerDialog({
  target,
  onClose,
  onPick,
}: {
  target: RequestTarget | null
  onClose: () => void
  onPick: (seasonNumber: number) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('requestPickSeason')}</DialogTitle>
          <DialogDescription>{target?.title}</DialogDescription>
        </DialogHeader>
        {target ? <SeasonList target={target} onPick={onPick} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function SeasonList({ target, onPick }: { target: RequestTarget; onPick: (seasonNumber: number) => void }) {
  const { t, i18n } = useTranslation()
  const tmdbId = parseTmdbMediaKey(target.mediaKey)?.tmdbId ?? 0
  const details = useMediaDetails('tv', tmdbId, getTmdbLanguage(i18n.language))
  const seasons = details.data?.id === tmdbId ? details.data.seasons : null

  if (details.isError) return <p className="text-destructive text-sm">{t('requestSeasonsFailed')}</p>
  if (!seasons) {
    return (
      <div className="grid gap-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    )
  }
  return (
    <ul className="grid max-h-[50vh] gap-1.5 overflow-y-auto">
      {seasons.map((season) => (
        <li key={season.seasonNumber}>
          <Button
            type="button"
            variant="outline"
            className="h-auto w-full justify-between gap-3 rounded-xl px-3 py-2.5 text-left"
            onClick={() => onPick(season.seasonNumber)}
          >
            <span className="min-w-0 truncate font-medium">{season.title}</span>
            <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
              {[
                season.airDate?.slice(0, 4),
                season.episodeCount ? t('episodesCount', { count: season.episodeCount }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </Button>
        </li>
      ))}
    </ul>
  )
}
