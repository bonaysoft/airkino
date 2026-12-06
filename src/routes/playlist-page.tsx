import type { PlaylistDetails, PlaylistEntry } from '@shared/types/shelf'
import { Ellipsis, GripVertical, LoaderCircle, Play, Shuffle, Star, Trash2, X } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { PlaylistCountLine, PlaylistThumb } from '@/components/collections/playlist-dialogs'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import {
  useDeletePlaylist,
  useMovePlaylistEntry,
  usePlaylist,
  useRemovePlaylistEntry,
} from '@/hooks/use-collection-queries'
import { ApiError } from '@/lib/api'
import { queueItems, startQueue } from '@/lib/play-queue'
import { cn } from '@/lib/utils'
import { brandClassName, primaryClassName, TopBar } from '@/routes/title-page'

type Translate = (key: string, options?: Record<string, unknown>) => string

/** An entry's line in a queue or list: the film, or "S1 E2 · Title" under its series. */
function entryLabel(entry: PlaylistEntry, t: Translate): string {
  if (entry.kind !== 'episode') return entry.title
  return `${entry.title} · ${t('playlistEpisode', {
    season: entry.seasonNumber,
    episode: entry.episodeNumber,
    title: entry.episodeTitle ?? '',
  })}`
}

/** "1 小时 18 分", or whole hours ("12 小时") from ten hours up. */
function formatDuration(seconds: number, t: Translate): string {
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes >= 600) return t('runtimeHours', { hours: Math.round(minutes / 60) })
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours && rest) return t('runtimeHoursMinutes', { hours, minutes: rest })
  return hours ? t('runtimeHours', { hours }) : t('runtimeMinutes', { minutes })
}

function entryHref(entry: PlaylistEntry): string | null {
  if (entry.tmdbId === null) return null
  if (entry.kind === 'movie') return `/movies/${entry.tmdbId}`
  if (entry.kind === 'episode')
    return `/series/${entry.tmdbId}${entry.seasonNumber !== null ? `?s=${entry.seasonNumber}` : ''}`
  return null
}

/**
 * A playlist (playlist.html): its cover and name, Play all and Shuffle, then its entries, which
 * can be dragged (or moved with the arrow keys) into a new order and removed.
 */
export function PlaylistPage() {
  const { id = '' } = useParams()
  const { t } = useTranslation()
  const playlist = usePlaylist(id)

  if (playlist.isPending) {
    return (
      <div className="relative px-4 pt-24 sm:px-[56px]">
        <TopBar />
        <Skeleton className="aspect-video w-full max-w-[360px] rounded-[14px] bg-glass" />
        <Skeleton className="mt-6 h-10 w-64 bg-glass" />
      </div>
    )
  }
  if (!playlist.data) {
    return (
      <div className="relative grid min-h-[60vh] place-items-center px-4 text-ink-2">
        <TopBar />
        {playlist.error instanceof ApiError && playlist.error.status === 404
          ? t('playlistNotFound')
          : t('playlistFailed')}
      </div>
    )
  }
  return <PlaylistView playlist={playlist.data} />
}

function PlaylistView({ playlist }: { playlist: PlaylistDetails }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [deleting, setDeleting] = useState(false)
  const remove = useDeletePlaylist()

  function play(shuffle: boolean) {
    const path = startQueue(
      playlist.id,
      queueItems(playlist.entries, (entry) => entryLabel(entry, t), shuffle),
    )
    if (path) navigate(path)
  }
  const playable = playlist.entries.some((entry) => entry.kind !== 'other' && entry.tmdbId !== null)
  const duration = playlist.runtimeSeconds ? formatDuration(playlist.runtimeSeconds, t) : null

  return (
    <div className="relative pb-16">
      <TopBar />
      <header className="grid items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[360px_1fr] sm:gap-9 sm:px-[56px] sm:pt-24">
        <PlaylistThumb
          covers={playlist.covers}
          className="w-full max-w-[360px] rounded-[14px] shadow-[0_18px_40px_color-mix(in_srgb,var(--shadow)_50%,transparent)]"
        />
        <div className="min-w-0">
          <small className="font-semibold text-[13px] text-ink-3">{t('playlistLabel')}</small>
          <h1 className="mt-1.5 font-bold text-[32px] text-ink leading-tight tracking-[-0.02em] sm:text-[40px]">
            {playlist.name}
          </h1>
          <div className="mt-2 text-[15px] text-ink-2 tabular-nums">
            <PlaylistCountLine playlist={playlist} />
            {duration ? ` · ${t('playlistRuntime', { duration })}` : null}
          </div>
          <div className="mt-[22px] flex items-center gap-3">
            <button
              type="button"
              disabled={!playable}
              onClick={() => play(false)}
              className={cn(primaryClassName, brandClassName, 'disabled:opacity-50')}
            >
              <Play className="size-5 shrink-0 fill-current" aria-hidden="true" />
              {t('playlistPlayAll')}
            </button>
            <button
              type="button"
              disabled={!playable}
              onClick={() => play(true)}
              className="inline-flex h-[52px] items-center gap-[9px] rounded-xl bg-glass-hover px-[22px] font-bold text-[16px] text-ink whitespace-nowrap transition-colors hover:bg-glass disabled:opacity-50 max-sm:flex-1 max-sm:px-3.5 max-sm:justify-center"
            >
              <Shuffle className="size-[18px]" aria-hidden="true" />
              {t('playlistShuffle')}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={t('more')}
                    className="grid size-[52px] shrink-0 place-items-center rounded-xl bg-glass text-ink-2 transition-colors hover:bg-glass-hover hover:text-ink"
                  >
                    <Ellipsis className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
                  </button>
                }
              />
              <DropdownMenuContent align="end" sideOffset={8} className="w-56 rounded-xl p-1.5">
                <DropdownMenuItem
                  variant="destructive"
                  className="gap-2.5 rounded-lg px-2.5 py-2 text-[14px]"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 strokeWidth={1.8} />
                  {t('playlistDelete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      {playlist.entries.length === 0 ? (
        <p className="px-4 pt-6 text-[15px] text-ink-2 sm:px-[56px]">{t('playlistEmpty')}</p>
      ) : (
        <PlaylistEntries playlist={playlist} />
      )}

      <Dialog open={deleting} onOpenChange={(next) => (remove.isPending ? null : setDeleting(next))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('playlistDelete')}</DialogTitle>
            <DialogDescription>{t('playlistDeleteConfirm', { name: playlist.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setDeleting(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(playlist.id, {
                  onSuccess: () => {
                    toast.success(t('playlistDeleted'))
                    navigate('/playlists', { replace: true })
                  },
                  onError: (error) => toast.error(error.message),
                })
              }
            >
              {remove.isPending ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : null}
              {t('delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

interface Drag {
  entryId: string
  from: number
  startY: number
  deltaY: number
  over: number
  /** Each row's vertical middle when the drag started. */
  middles: number[]
  height: number
}

/**
 * The entries, reordered by dragging the handle (mouse or touch) or by the arrow keys on it.
 * A move shows at once and is saved; the shared list follows in every Jellyfin client.
 */
function PlaylistEntries({ playlist }: { playlist: PlaylistDetails }) {
  const { t } = useTranslation()
  const move = useMovePlaylistEntry(playlist.id)
  const removeEntry = useRemovePlaylistEntry(playlist.id)
  const rows = useRef(new Map<string, HTMLLIElement>())
  const handles = useRef(new Map<string, HTMLButtonElement>())
  const [drag, setDrag] = useState<Drag | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [focusAfterMove, setFocusAfterMove] = useState<string | null>(null)

  useEffect(() => {
    if (!focusAfterMove) return
    handles.current.get(focusAfterMove)?.focus()
    setFocusAfterMove(null)
  }, [focusAfterMove])

  function commit(entryId: string, position: number) {
    move.mutate(
      { entryId, position },
      {
        onSuccess: () => setAnnouncement(t('playlistMoved', { position: position + 1 })),
        onError: (error) => toast.error(error.message),
      },
    )
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, entryId: string, from: number) {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const rects = playlist.entries.map((entry) => rows.current.get(entry.entryId)?.getBoundingClientRect())
    setDrag({
      entryId,
      from,
      startY: event.clientY,
      deltaY: 0,
      over: from,
      middles: rects.map((rect) => (rect ? rect.top + rect.height / 2 : 0)),
      height: rects[from]?.height ?? 0,
    })
  }

  function dragMove(event: PointerEvent<HTMLButtonElement>) {
    if (!drag) return
    const deltaY = event.clientY - drag.startY
    const center = (drag.middles[drag.from] ?? 0) + deltaY
    const over = drag.middles.filter((middle, index) => index !== drag.from && middle < center).length
    setDrag({ ...drag, deltaY, over })
  }

  function endDrag() {
    if (!drag) return
    if (drag.over !== drag.from) commit(drag.entryId, drag.over)
    setDrag(null)
  }

  function keyMove(event: KeyboardEvent<HTMLButtonElement>, entryId: string, index: number) {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    const position = index + step
    if (!step || position < 0 || position >= playlist.entries.length) return
    event.preventDefault()
    commit(entryId, position)
    setFocusAfterMove(entryId)
  }

  /** How far a row shifts while another is dragged past it. */
  function shift(index: number): number {
    if (!drag || index === drag.from) return 0
    if (drag.from < index && index <= drag.over) return -drag.height
    if (drag.over <= index && index < drag.from) return drag.height
    return 0
  }

  return (
    <section aria-label={playlist.name} className="px-4 sm:px-[56px]">
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <ol className="flex flex-col">
        {playlist.entries.map((entry, index) => {
          const dragging = drag?.entryId === entry.entryId
          const href = entryHref(entry)
          const label = entryLabel(entry, t)
          return (
            <li
              key={entry.entryId}
              ref={(node) => {
                if (node) rows.current.set(entry.entryId, node)
                else rows.current.delete(entry.entryId)
              }}
              style={{ transform: `translateY(${dragging ? drag.deltaY : shift(index)}px)` }}
              className={cn(
                'relative grid grid-cols-[28px_22px_56px_1fr_auto] items-center gap-x-3 border-line border-b bg-ground py-3.5 sm:grid-cols-[28px_28px_72px_1fr_auto] sm:gap-x-5',
                dragging
                  ? 'z-10 rounded-lg shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)]'
                  : drag && 'transition-transform duration-200 ease-out-quint',
              )}
            >
              <button
                type="button"
                ref={(node) => {
                  if (node) handles.current.set(entry.entryId, node)
                  else handles.current.delete(entry.entryId)
                }}
                aria-label={t('playlistDragHandle', { title: label })}
                onPointerDown={(event) => startDrag(event, entry.entryId, index)}
                onPointerMove={dragMove}
                onPointerUp={endDrag}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(event) => keyMove(event, entry.entryId, index)}
                className={cn(
                  'grid size-7 touch-none place-items-center rounded-md text-ink-3 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand',
                  dragging ? 'cursor-grabbing' : 'cursor-grab',
                )}
              >
                <GripVertical className="size-4" aria-hidden="true" />
              </button>
              <span className="text-center font-bold text-[18px] text-ink-3 tabular-nums">{index + 1}</span>
              <EntryLink href={href}>
                <span className="block aspect-[2/3] overflow-hidden rounded-[7px] bg-ground-raise">
                  {entry.posterUrl ? (
                    <img src={entry.posterUrl} alt="" loading="lazy" className="size-full object-cover" />
                  ) : null}
                </span>
              </EntryLink>
              <div className="min-w-0">
                <h3 className="truncate font-bold text-[16px] text-ink">
                  {entry.title}
                  {entry.kind === 'episode' ? (
                    <span className="ml-2 font-medium text-[14px] text-ink-2">
                      {t('playlistEpisode', {
                        season: entry.seasonNumber,
                        episode: entry.episodeNumber,
                        title: entry.episodeTitle ?? '',
                      })}
                    </span>
                  ) : entry.releaseYear ? (
                    <span className="ml-2 font-medium text-[14px] text-ink-3 tabular-nums">{entry.releaseYear}</span>
                  ) : null}
                </h3>
                {entry.overview ? (
                  <p className="mt-1.5 line-clamp-2 max-w-[72ch] text-[14px] text-ink-2 leading-[1.6] max-sm:hidden">
                    {entry.overview}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-2.5 text-[13px] text-ink-3">
                {entry.rating ? (
                  <span className="mr-2 inline-flex items-center gap-1 text-ink-2 tabular-nums max-sm:hidden">
                    <Star className="size-[13px] fill-in-flight text-in-flight" aria-hidden="true" />
                    {entry.rating.toFixed(1)}
                  </span>
                ) : null}
                <button
                  type="button"
                  aria-label={t('playlistRemove', { title: label })}
                  disabled={removeEntry.isPending}
                  onClick={() =>
                    removeEntry.mutate(entry.entryId, {
                      onSuccess: () => setAnnouncement(t('playlistRemoved')),
                      onError: (error) => toast.error(error.message),
                    })
                  }
                  className="grid size-[34px] place-items-center rounded-[9px] bg-glass-hover text-ink transition-colors hover:bg-glass disabled:opacity-60"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function EntryLink({ href, children }: { href: string | null; children: ReactNode }) {
  return href ? (
    <Link to={href} className="block">
      {children}
    </Link>
  ) : (
    <span className="block">{children}</span>
  )
}
