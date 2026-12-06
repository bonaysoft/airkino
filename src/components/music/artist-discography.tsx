import { ARTIST_RELEASE_KINDS, type ArtistReleaseKind } from '@shared/music-releases'
import type { LibraryTrack } from '@shared/types/library'
import type { MusicAlbumDetails } from '@shared/types/metadata'
import type { RequestSummary } from '@shared/types/requests'
import { Check, ChevronRight, Disc3, Heart, LayoutGrid, List, Play, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { HoldingFilter, type HoldingFilterValue } from '@/components/holding-filter'
import { requestLine } from '@/components/requests/request-status'
import { ScrollRow } from '@/components/scroll-row'
import { Skeleton } from '@/components/ui/skeleton'
import { useMusicAlbumPage } from '@/hooks/use-resource-queries'
import { cn } from '@/lib/utils'
import { AlbumCover } from './music-chrome'
import { albumPath, formatClock } from './music-format'

/** One release of an artist, with where the library stands on it. */
export interface DiscographyEntry {
  mediaKey: string
  title: string
  year: string | null
  /** The section of the discography it is listed in. */
  kind: ArtistReleaseKind
  /** Its kind or lead artist when the section does not say it: EP, Single, or who leads an appearance. */
  label: string | null
  /** The artist's own studio album or EP, which a request for the artist's albums offers. */
  studio: boolean
  coverUrl: string | null
  fallbackCoverUrl: string | null
  /** The library holds it. */
  held: boolean
  /** How many of its tracks the library holds. */
  heldTracks: number
  /** How many tracks its release lists, when the library has read it; 0 when not. */
  listedTracks: number
  /** The library's open request for it, while it is being got. */
  request: RequestSummary | null
}

type DiscographyView = 'shelf' | 'list'

const VIEW_STORAGE_KEY = 'airkino.discography.view'

function readView(): DiscographyView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === 'list' ? 'list' : 'shelf'
  } catch {
    return 'shelf'
  }
}

function saveView(view: DiscographyView) {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view)
  } catch {
    // The view is a convenience; without storage it falls back to the shelf.
  }
}

/**
 * An artist's whole discography by kind (Albums, Singles & EPs, Compilations, Live, Soundtracks,
 * remixes and more, Appears on), as shelves of records or lists, a kind they have none of left
 * out. A record the library holds shows its disc beside the sleeve; one being got shows where it
 * stands; the rest can be requested one by one here, or the albums together from the page's Request.
 */
export function ArtistDiscography({
  entries,
  liked,
  onLike,
  onPlay,
  onRequest,
  tracks,
  onChooseRelease,
}: {
  entries: DiscographyEntry[]
  /** The held tracks of the artist's albums, to show which of an album's tracks are held. */
  tracks: LibraryTrack[]
  /** Choose a release for an album; offered to administrators only. */
  onChooseRelease?: (entry: DiscographyEntry) => void
  liked: (mediaKey: string) => boolean
  onLike: (mediaKey: string) => void
  onPlay: (mediaKey: string) => void
  onRequest: (entry: DiscographyEntry) => void
}) {
  const { t } = useTranslation()
  const [view, setView] = useState<DiscographyView>(readView)
  const [filter, setFilter] = useState<HoldingFilterValue>('all')
  const heldCount = entries.filter((entry) => entry.held).length
  const counts = { all: entries.length, held: heldCount, missing: entries.length - heldCount }
  const shown = entries.filter((entry) => (filter === 'held' ? entry.held : filter === 'missing' ? !entry.held : true))
  const sections = ARTIST_RELEASE_KINDS.map((kind) => ({
    kind,
    entries: shown.filter((entry) => entry.kind === kind),
  })).filter((section) => section.entries.length > 0)
  const changeView = (next: DiscographyView) => {
    setView(next)
    saveView(next)
  }

  return (
    <section aria-label={t('musicDiscography')} className="pb-12">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 pt-2 sm:px-[56px]">
        <h2 className="font-bold text-[20px] text-ink">{t('musicDiscography')}</h2>
        <HoldingFilter value={filter} counts={counts} onChange={setFilter} />
        <div className="ml-auto">
          <fieldset className="flex rounded-full bg-glass p-0.5" aria-label={t('musicDiscographyView')}>
            <ViewButton
              label={t('musicDiscographyShelf')}
              active={view === 'shelf'}
              onClick={() => changeView('shelf')}
            >
              <LayoutGrid className="size-4" strokeWidth={1.8} aria-hidden="true" />
            </ViewButton>
            <ViewButton label={t('musicDiscographyList')} active={view === 'list'} onClick={() => changeView('list')}>
              <List className="size-4" strokeWidth={1.8} aria-hidden="true" />
            </ViewButton>
          </fieldset>
        </div>
      </div>
      {sections.length === 0 ? (
        <p className="px-4 pt-6 text-[14px] text-ink-3 sm:px-[56px]">{t('musicDiscographyEmpty')}</p>
      ) : (
        sections.map((section) => (
          <section key={section.kind} aria-label={t(`musicReleaseKind_${section.kind}`)} className="pt-7">
            <h3 className="px-4 font-semibold text-[17px] text-ink sm:px-[56px]">
              {t(`musicReleaseKind_${section.kind}`)}
              <span className="ml-2 font-normal text-[14px] text-ink-3 tabular-nums">{section.entries.length}</span>
            </h3>
            {view === 'shelf' ? (
              <Shelf wide={section.kind === 'album'}>
                {section.entries.map((entry) => (
                  <RecordCard
                    key={entry.mediaKey}
                    entry={entry}
                    liked={liked(entry.mediaKey)}
                    onLike={() => onLike(entry.mediaKey)}
                    onPlay={() => onPlay(entry.mediaKey)}
                    onRequest={() => onRequest(entry)}
                    className={section.kind === 'album' ? undefined : 'w-[150px] flex-none snap-start sm:w-[190px]'}
                  />
                ))}
              </Shelf>
            ) : (
              <ol className="px-4 pt-2 sm:px-[56px]">
                {section.entries.map((entry) => (
                  <DiscographyRow
                    key={entry.mediaKey}
                    entry={entry}
                    tracks={tracks}
                    onPlay={() => onPlay(entry.mediaKey)}
                    onRequest={() => onRequest(entry)}
                    onChooseRelease={onChooseRelease ? () => onChooseRelease(entry) : undefined}
                  />
                ))}
              </ol>
            )}
          </section>
        ))
      )}
    </section>
  )
}

/**
 * The records of one kind: the albums in a grid, as the heart of the page; every other kind in a
 * row that scrolls sideways, so a long run of singles or live records does not bury what follows.
 */
function Shelf({ wide, children }: { wide: boolean; children: React.ReactNode }) {
  if (wide) {
    return (
      <div className="grid grid-cols-2 gap-x-4 gap-y-7 px-4 pt-4 sm:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] sm:gap-x-6 sm:gap-y-9 sm:px-[56px]">
        {children}
      </div>
    )
  }
  return (
    <div className="px-4 pt-4 sm:px-[56px]">
      <ScrollRow className="gap-4 pb-2 sm:gap-6">{children}</ScrollRow>
    </div>
  )
}

function ViewButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'grid h-8 w-9 place-items-center rounded-full transition-colors',
        active ? 'bg-glass-hover text-ink' : 'text-ink-3 hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** Where an album stands in a short line: in the library, the request's state, or its year and kind. */
function entryLine(
  entry: DiscographyEntry,
  t: (key: string, options?: Record<string, unknown>) => string,
  language: string,
) {
  const facts = [entry.year, entry.label].filter(Boolean).join(' · ')
  if (entry.held) return { text: facts, state: t('musicInLibrary'), tone: 'ready' as const }
  if (entry.request) return { text: facts, state: requestLine(entry.request, t, language), tone: 'in-flight' as const }
  return { text: facts, state: null, tone: null }
}

/**
 * A record on the shelf: the album's sleeve, and for one the library holds, its vinyl standing out
 * of the sleeve with the cover on its label; on hover the disc slides further out and turns. A
 * record being got shows a faint disc; one the library lacks shows the sleeve alone.
 */
function RecordCard({
  entry,
  liked,
  onLike,
  onPlay,
  onRequest,
  className,
}: {
  entry: DiscographyEntry
  liked: boolean
  onLike: () => void
  onPlay: () => void
  onRequest: () => void
  className?: string
}) {
  const { t, i18n } = useTranslation()
  const line = entryLine(entry, t, i18n.language)
  const to = albumPath(entry.mediaKey)
  return (
    <div className={cn('group/record min-w-0', className)}>
      <div className="relative pr-[16%]">
        {entry.held || entry.request ? (
          <Vinyl
            coverUrl={entry.coverUrl ?? entry.fallbackCoverUrl}
            faint={!entry.held}
            className="absolute top-[3%] right-0 w-[84%]"
          />
        ) : null}
        <div className="relative transition-transform duration-[400ms] ease-out-quint group-hover/record:-translate-y-1">
          <Link
            to={to}
            aria-label={entry.title}
            className="block aspect-square overflow-hidden rounded-[6px] bg-ground-raise shadow-[0_14px_30px_color-mix(in_srgb,var(--shadow)_50%,transparent)] focus-visible:outline-2 focus-visible:outline-brand"
          >
            <AlbumCover url={entry.coverUrl} fallbackUrl={entry.fallbackCoverUrl} className="size-full" />
            {/* The sleeve's edge catches the light. */}
            <span className="pointer-events-none absolute inset-0 rounded-[6px] ring-1 ring-ink/10 ring-inset" />
          </Link>
          <button
            type="button"
            aria-label={liked ? t('musicUnlikeAlbum') : t('musicLikeAlbum')}
            aria-pressed={liked}
            onClick={onLike}
            className={cn(
              'absolute top-1.5 right-1.5 grid size-8 place-items-center text-ink opacity-0 drop-shadow-[0_1px_4px_var(--shadow)] transition-opacity focus-visible:opacity-100 group-hover/record:opacity-100',
              liked && 'opacity-100',
            )}
          >
            <Heart className={cn('size-5', liked && 'fill-current')} />
          </button>
          {entry.held ? (
            <button
              type="button"
              aria-label={t('musicPlayAlbum', { title: entry.title })}
              onClick={onPlay}
              className="absolute right-2.5 bottom-2.5 grid size-10 translate-y-1.5 place-items-center rounded-full bg-brand text-brand-ink opacity-0 transition-all duration-200 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover/record:translate-y-0 group-hover/record:opacity-100 max-sm:hidden"
            >
              <Play className="ml-0.5 size-4 fill-current" />
            </button>
          ) : !entry.request ? (
            <button
              type="button"
              onClick={onRequest}
              className="absolute right-2.5 bottom-2.5 inline-flex h-9 translate-y-1.5 items-center gap-1.5 rounded-full bg-brand px-3.5 font-semibold text-[13px] text-brand-ink opacity-0 transition-all duration-200 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover/record:translate-y-0 group-hover/record:opacity-100 max-sm:hidden"
            >
              {t('titleGet')}
            </button>
          ) : null}
        </div>
      </div>
      <Link to={to} tabIndex={-1} className="block pr-[16%]">
        <b className="mt-3 block truncate font-semibold text-[14px] text-ink">{entry.title}</b>
        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-ink-3">
          {line.state ? (
            <span className={cn('truncate', line.tone === 'ready' ? 'text-ready' : 'text-in-flight')}>
              {line.state}
            </span>
          ) : null}
          {line.state && line.text ? <span aria-hidden="true">·</span> : null}
          {line.text ? <span className="truncate tabular-nums">{line.text}</span> : null}
        </span>
      </Link>
    </div>
  )
}

/**
 * A vinyl disc: grooves around a label printed with the album cover and a spindle hole. It keeps
 * the dark values in both appearances, as everything drawn on artwork does.
 */
function Vinyl({ coverUrl, faint, className }: { coverUrl: string | null; faint: boolean; className?: string }) {
  return (
    <div
      data-theme="dark"
      aria-hidden="true"
      className={cn(
        'aspect-square rounded-full transition-transform duration-[700ms] ease-out-quint group-hover/record:translate-x-[34%] group-hover/record:rotate-[160deg]',
        faint && 'opacity-40',
        className,
      )}
    >
      <div
        className="relative size-full rounded-full shadow-[0_10px_24px_color-mix(in_srgb,var(--shadow)_55%,transparent)]"
        style={{
          background: [
            // A sheen across the grooves, as a record catches a lamp.
            'conic-gradient(from 30deg, transparent 0deg, color-mix(in srgb, var(--ink) 9%, transparent) 25deg, transparent 60deg, transparent 180deg, color-mix(in srgb, var(--ink) 7%, transparent) 210deg, transparent 245deg)',
            'repeating-radial-gradient(circle at center, var(--shade) 0px, var(--shade) 1.5px, color-mix(in srgb, var(--ink) 7%, var(--shade)) 2px, var(--shade) 2.6px)',
          ].join(', '),
        }}
      >
        <span className="absolute inset-[33%] overflow-hidden rounded-full bg-ground-raise ring-2 ring-shade">
          {coverUrl ? <img src={coverUrl} alt="" className="size-full object-cover" /> : null}
        </span>
        <span className="absolute inset-[48.5%] rounded-full bg-shade" />
      </div>
    </div>
  )
}

/** A row of the list: the cover, the title with its year and kind, and its state or Request. */
function DiscographyRow({
  entry,
  tracks,
  onPlay,
  onRequest,
  onChooseRelease,
}: {
  entry: DiscographyEntry
  tracks: LibraryTrack[]
  onPlay: () => void
  onRequest: () => void
  onChooseRelease?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [counted, setCounted] = useState<TrackCount | null>(null)
  const line = entryLine(entry, t, i18n.language)
  const held = tracks.filter((track) => track.albumKey === entry.mediaKey)
  return (
    <li className="border-line border-b transition-colors last:border-b-0 has-[>div>button[aria-expanded]:hover]:bg-glass/40">
      <div className="relative flex items-center gap-3 py-2.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={t(open ? 'musicHideTracks' : 'musicShowTracks', { title: entry.title })}
          onClick={() => setOpen((now) => !now)}
          className="peer grid size-8 shrink-0 place-items-center rounded-full text-ink-3 transition-colors after:absolute after:inset-0 after:content-[''] hover:text-ink"
        >
          <ChevronRight
            className={cn('size-4 transition-transform', open && 'rotate-90')}
            strokeWidth={2}
            aria-hidden="true"
          />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-3.5">
          <Link
            to={albumPath(entry.mediaKey)}
            tabIndex={-1}
            aria-hidden="true"
            className="relative z-10 size-12 shrink-0 overflow-hidden rounded-[5px] bg-ground-raise"
          >
            <AlbumCover url={entry.coverUrl} fallbackUrl={entry.fallbackCoverUrl} className="size-full" />
          </Link>
          <span className="min-w-0">
            <Link
              to={albumPath(entry.mediaKey)}
              className="relative z-10 block max-w-full truncate font-semibold text-[15px] text-ink hover:underline"
            >
              {entry.title}
            </Link>
            {line.text ? <span className="block truncate text-[13px] text-ink-3 tabular-nums">{line.text}</span> : null}
          </span>
        </div>
        <TrackShare entry={entry} counted={counted} />
        {entry.held ? (
          <button
            type="button"
            onClick={onPlay}
            aria-label={t('musicPlayAlbum', { title: entry.title })}
            className="relative z-10 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-[13px] text-ready transition-colors hover:bg-glass"
          >
            <Disc3 className="size-4" strokeWidth={1.8} aria-hidden="true" />
            {t('musicInLibrary')}
            <Play className="size-3.5 fill-current" aria-hidden="true" />
          </button>
        ) : entry.request ? (
          <span className="shrink-0 px-3 font-semibold text-[13px] text-in-flight">{line.state}</span>
        ) : (
          <button
            type="button"
            onClick={onRequest}
            className="relative z-10 h-9 shrink-0 rounded-full border border-line px-4 font-semibold text-[13px] text-ink-2 transition-colors hover:bg-glass hover:text-ink"
          >
            {t('titleGet')}
          </button>
        )}
        {onChooseRelease ? (
          <button
            type="button"
            onClick={onChooseRelease}
            aria-label={t('musicChooseRelease', { title: entry.title })}
            title={t('musicChooseReleaseShort')}
            className="relative z-10 grid size-9 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-glass hover:text-ink"
          >
            <Search className="size-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      {open ? <AlbumTracks albumKey={entry.mediaKey} held={held} onCounted={setCounted} /> : null}
    </li>
  )
}

interface TrackCount {
  held: number
  total: number
}

/**
 * How many of an album's tracks the library holds, out of how many it has. An album the library
 * lacks has no count until its row opens and reads its tracks.
 */
function TrackShare({ entry, counted }: { entry: DiscographyEntry; counted: TrackCount | null }) {
  const { t } = useTranslation()
  const count = counted ?? (entry.held ? { held: entry.heldTracks, total: entry.listedTracks } : null)
  if (!count) return null
  return (
    <span className="shrink-0 text-right text-[13px] text-ink-3 tabular-nums max-sm:hidden">
      {count.total > 0
        ? t('musicTrackShare', { held: count.held, total: count.total })
        : t('musicTrackCount', { count: count.held })}
    </span>
  )
}

/**
 * An album's tracks under its row, read when the row opens: each with its length and whether the
 * library holds it. It hands its row the count, which the row keeps once it closes.
 */
function AlbumTracks({
  albumKey,
  held,
  onCounted,
}: {
  albumKey: string
  held: LibraryTrack[]
  onCounted: (count: TrackCount) => void
}) {
  const { t } = useTranslation()
  const { album, isPending, error } = useMusicAlbumPage(albumKey)
  const rows = album ? trackRows(album, held) : null
  const heldCount = rows?.filter((row) => row.held).length ?? 0
  const total = rows?.length ?? 0
  const ready = rows !== null
  useEffect(() => {
    if (ready) onCounted({ held: heldCount, total })
  }, [ready, heldCount, total, onCounted])
  if (isPending) {
    return (
      <div className="grid gap-2 pb-4 pl-[44px]">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-5 w-2/3 bg-glass" />
        ))}
      </div>
    )
  }
  if (!album || !rows) {
    return (
      <p className="pb-4 pl-[44px] text-[13px] text-ink-3">
        {error instanceof Error ? error.message : t('musicNoTracks')}
      </p>
    )
  }
  return (
    <div className="pb-4 pl-[44px]">
      {rows.length === 0 ? (
        <p className="text-[13px] text-ink-3">{t('musicNoTracks')}</p>
      ) : (
        <ol>
          {rows.map((row) => (
            <li
              key={row.key}
              className="grid grid-cols-[1.75rem_1fr_auto_4.5rem] items-center gap-x-3 rounded-md py-1.5 pr-2 text-[14px] hover:bg-glass"
            >
              <span className="text-right text-[13px] text-ink-3 tabular-nums">{row.number}</span>
              <span className={cn('truncate', row.held ? 'text-ink' : 'text-ink-2')}>{row.title}</span>
              <span className="text-ink-3 tabular-nums">
                {row.durationMs ? formatClock(row.durationMs / 1000) : ''}
              </span>
              <span
                className={cn(
                  'inline-flex items-center justify-end gap-1 text-[12px]',
                  row.held ? 'text-ready' : 'text-ink-3',
                )}
              >
                {row.held ? <Check className="size-3.5" strokeWidth={2.4} aria-hidden="true" /> : null}
                {row.held ? t('musicTrackHeld') : t('musicTrackMissing')}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/** An album's tracks in order, each matched to the library's file of it, if any. */
function trackRows(album: MusicAlbumDetails, held: LibraryTrack[]) {
  const discs = album.media.length
  // A file is placed by its recording; else by its place, the disc left out of a one-disc album,
  // since the edition MusicBrainz prefers may number its only disc otherwise.
  const byRecording = new Map(held.flatMap((track) => (track.recordingKey ? [[track.recordingKey, track]] : [])))
  const byPlace = new Map(
    held.map((track) => [discs > 1 ? `${track.discNumber}:${track.trackNumber}` : `${track.trackNumber}`, track]),
  )
  const rows = album.media.flatMap((medium) =>
    medium.tracks.map((track) => {
      const file =
        (track.recordingMediaKey ? byRecording.get(track.recordingMediaKey) : undefined) ??
        byPlace.get(discs > 1 ? `${medium.position}:${track.position}` : `${track.position}`) ??
        null
      return {
        key: `${medium.position}:${track.position}`,
        number: discs > 1 ? `${medium.position}-${track.position}` : String(track.position),
        title: track.title,
        durationMs: track.lengthMs ?? file?.durationMs ?? null,
        held: file !== null,
      }
    }),
  )
  return rows
}
