import { Heart, Music2, Play } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { KindHeader } from '@/components/title/films-chrome'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { formatClock } from './music-format'

export type MusicTab = 'library' | 'discover' | 'saved'

export const musicTabPaths: Record<MusicTab, string> = {
  library: '/music',
  discover: '/music/discover',
  saved: '/music/saved',
}

/** The Music top bar (music.html): Library, Discover and Saved, like Films & Series. */
export function MusicHeader({ tab }: { tab: MusicTab }) {
  const { t } = useTranslation()
  const tabs: Array<[MusicTab, string]> = [
    ['library', t('filmsTabLibrary')],
    ['discover', t('filmsTabDiscover')],
    ['saved', t('filmsTabSaved')],
  ]
  return (
    <KindHeader
      title={t('navMusic')}
      tabs={tabs.map(([key, label]) => ({ to: musicTabPaths[key], label, current: key === tab }))}
    />
  )
}

/** Square album covers in a grid that fills the width (music.html .agrid): two columns on a phone. */
export function AlbumGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section
      aria-label={label}
      className="grid grid-cols-2 gap-x-3 gap-y-5 px-4 pt-3 pb-10 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-x-[18px] sm:gap-y-7 sm:px-[56px] sm:pt-4 sm:pb-14"
    >
      {children}
    </section>
  )
}

export function AlbumGridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <AlbumGrid>
      {Array.from({ length: count }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
        <div key={index}>
          <Skeleton className="aspect-square w-full rounded-[10px] bg-glass" />
          <Skeleton className="mt-2.5 h-4 w-3/4 bg-glass" />
        </div>
      ))}
    </AlbumGrid>
  )
}

/** A square cover, or a quiet note glyph when the album has none. */
export function AlbumCover({ url, fallbackUrl, className }: AlbumCoverProps) {
  return (
    <AlbumCoverImage
      key={JSON.stringify([url, fallbackUrl])}
      url={url}
      fallbackUrl={fallbackUrl}
      className={className}
    />
  )
}

interface AlbumCoverProps {
  url: string | null
  fallbackUrl?: string | null
  className?: string
}

function AlbumCoverImage({ url, fallbackUrl, className }: AlbumCoverProps) {
  const [failed, setFailed] = useState(0)
  const primary = url ?? fallbackUrl
  const fallback = url && fallbackUrl !== url ? fallbackUrl : null
  const source = failed === 0 ? primary : failed === 1 ? fallback : null
  if (!source) {
    return (
      <span className={cn('grid place-items-center bg-ground-raise text-ink-3', className)}>
        <Music2 className="size-1/4" strokeWidth={1.5} aria-hidden="true" />
      </span>
    )
  }
  return (
    <img
      src={source}
      alt=""
      loading="lazy"
      className={cn('object-cover', className)}
      onError={() => setFailed(failed + 1)}
    />
  )
}

/**
 * An album card (music.html .acard): the cover with the like mark in its corner, which shows on
 * hover or once liked, and a play button on hover when the album can play.
 */
export function AlbumCard({
  to,
  title,
  subtitle,
  coverUrl,
  fallbackCoverUrl,
  liked,
  onLike,
  onPlay,
  className,
}: {
  to: string
  title: string
  subtitle: string | null
  coverUrl: string | null
  fallbackCoverUrl?: string | null
  liked?: boolean
  onLike?: () => void
  onPlay?: () => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <div className={cn('group/album min-w-0', className)}>
      <div className="relative transition-transform duration-[400ms] ease-out-quint group-hover/album:-translate-y-1">
        <Link
          to={to}
          aria-label={title}
          className="block aspect-square overflow-hidden rounded-[10px] bg-ground-raise shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] focus-visible:outline-2 focus-visible:outline-brand"
        >
          <AlbumCover url={coverUrl} fallbackUrl={fallbackCoverUrl} className="size-full" />
        </Link>
        {onLike ? (
          <button
            type="button"
            aria-label={liked ? t('musicUnlikeAlbum') : t('musicLikeAlbum')}
            aria-pressed={Boolean(liked)}
            onClick={onLike}
            className={cn(
              'absolute top-1.5 right-1.5 grid size-8 place-items-center text-ink opacity-0 drop-shadow-[0_1px_4px_var(--shadow)] transition-opacity focus-visible:opacity-100 group-hover/album:opacity-100',
              liked && 'opacity-100',
            )}
          >
            <Heart className={cn('size-5', liked && 'fill-current')} />
          </button>
        ) : null}
        {onPlay ? (
          <button
            type="button"
            aria-label={t('musicPlayAlbum', { title })}
            onClick={onPlay}
            className="absolute right-2.5 bottom-2.5 grid size-10 translate-y-1.5 place-items-center rounded-full bg-brand text-brand-ink opacity-0 transition-all duration-200 focus-visible:translate-y-0 focus-visible:opacity-100 group-hover/album:translate-y-0 group-hover/album:opacity-100 max-sm:hidden"
          >
            <Play className="ml-0.5 size-4 fill-current" />
          </button>
        ) : null}
      </div>
      <Link to={to} tabIndex={-1} className="block">
        <b className="mt-2.5 block truncate font-semibold text-[14px] text-ink">{title}</b>
        {subtitle ? <span className="mt-0.5 block truncate text-[13px] text-ink-3">{subtitle}</span> : null}
      </Link>
    </div>
  )
}

/** The head of a track table (album.html .thd). */
export function TrackTableHead({ withAlbum = false }: { withAlbum?: boolean }) {
  const { t } = useTranslation()
  return (
    <div
      className={cn(
        'mb-1.5 grid gap-3 border-line border-b px-3 pb-2 font-semibold text-[12px] text-ink-3',
        trackColumns(withAlbum),
      )}
    >
      <span className="text-center">#</span>
      <span>{t('musicTrackTitle')}</span>
      {withAlbum ? <span className="max-md:hidden">{t('musicTrackAlbum')}</span> : null}
      <span className="max-sm:hidden">{t('musicTrackQuality')}</span>
      <span />
      <span className="text-right">{t('musicTrackLength')}</span>
    </div>
  )
}

function trackColumns(withAlbum: boolean): string {
  return withAlbum
    ? 'grid-cols-[32px_minmax(0,1fr)_40px_52px] sm:grid-cols-[40px_minmax(0,1fr)_120px_40px_60px] md:grid-cols-[40px_minmax(0,1.4fr)_minmax(0,1fr)_120px_40px_60px]'
    : 'grid-cols-[32px_minmax(0,1fr)_40px_52px] sm:grid-cols-[40px_minmax(0,1fr)_120px_40px_60px]'
}

/**
 * A track row (album.html .tr). A playable row plays on click; the playing one shows the
 * equalizer in place of its number. A row the drive does not hold is dimmed.
 */
export function TrackRow({
  number,
  title,
  to,
  subtitle,
  album,
  quality,
  durationMs,
  playing,
  current,
  onPlay,
  liked,
  likePending,
  onLike,
}: {
  number: number | null
  title: string
  /** The song's own page, which the title opens. */
  to?: string | null
  subtitle?: ReactNode
  album?: ReactNode
  /** The file's format, or for a song the drive lacks, its Get it. */
  quality: ReactNode
  durationMs: number | null
  playing?: boolean
  current?: boolean
  onPlay?: () => void
  liked: boolean
  likePending?: boolean
  onLike?: () => void
}) {
  const { t } = useTranslation()
  const withAlbum = album !== undefined
  return (
    <div
      className={cn(
        'group/track grid h-[52px] items-center gap-3 rounded-[10px] px-3 text-[15px] text-ink-2 transition-colors hover:bg-glass',
        trackColumns(withAlbum),
        current && 'text-ink',
        !onPlay && 'text-ink-3',
      )}
      aria-current={current ? 'true' : undefined}
    >
      <span className="grid place-items-center text-[14px] text-ink-3 tabular-nums">
        {current && playing ? (
          <Equalizer />
        ) : onPlay ? (
          <>
            <span className={cn('group-hover/track:hidden', current && 'text-ink')}>{number ?? '·'}</span>
            <button
              type="button"
              aria-label={t('musicPlayTrack', { title })}
              onClick={onPlay}
              className="hidden text-ink group-hover/track:grid"
            >
              <Play className="size-3.5 fill-current" />
            </button>
          </>
        ) : (
          (number ?? '·')
        )}
      </span>
      {to ? (
        <span className="min-w-0">
          <Link to={to} className={cn('block truncate hover:underline', current && 'font-bold text-ink')}>
            {title}
          </Link>
          {subtitle ? <span className="block truncate text-[12px] text-ink-3">{subtitle}</span> : null}
        </span>
      ) : onPlay ? (
        <button type="button" onClick={onPlay} className="min-w-0 text-left" tabIndex={-1}>
          <span className={cn('block truncate', current && 'font-bold text-ink')}>{title}</span>
          {subtitle ? <span className="block truncate text-[12px] text-ink-3">{subtitle}</span> : null}
        </button>
      ) : (
        <span className="min-w-0">
          <span className="block truncate">{title}</span>
          {subtitle ? <span className="block truncate text-[12px] text-ink-3">{subtitle}</span> : null}
        </span>
      )}
      {withAlbum ? <span className="truncate text-[13px] text-ink-3 max-md:hidden">{album}</span> : null}
      <span className="text-[12px] text-ink-3 max-sm:hidden">{quality ?? ''}</span>
      <span className="grid place-items-center">
        {onLike ? (
          <button
            type="button"
            aria-label={liked ? t('musicUnlikeSong') : t('musicLikeSong')}
            aria-pressed={liked}
            disabled={likePending}
            onClick={onLike}
            className={cn(
              'grid place-items-center text-ink-3 opacity-0 transition-opacity hover:text-ink focus-visible:opacity-100 group-hover/track:opacity-100 max-sm:opacity-100',
              liked && 'text-ink opacity-100',
            )}
          >
            <Heart className={cn('size-4', liked && 'fill-current')} />
          </button>
        ) : null}
      </span>
      <span className="text-right text-[14px] text-ink-3 tabular-nums">
        {durationMs ? formatClock(durationMs / 1000) : ''}
      </span>
    </div>
  )
}

/** The playing track's equalizer (album.html .eq); still under reduced motion. */
function Equalizer() {
  const { t } = useTranslation()
  return (
    <span role="img" aria-label={t('musicNowPlaying')} className="inline-flex h-3.5 items-end gap-0.5">
      {[0.6, 1, 0.4].map((height, index) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the three bars are fixed
          key={index}
          className="w-[3px] animate-pulse rounded-[1px] bg-ink motion-reduce:animate-none"
          style={{ height: `${height * 100}%`, animationDelay: `${index * 150}ms` }}
        />
      ))}
    </span>
  )
}

/** An artist as a round portrait (the cover of their newest album) with a caption. */
export function ArtistCard({
  to,
  name,
  subtitle,
  coverUrl,
  className,
}: {
  to: string | null
  name: string
  subtitle: string | null
  coverUrl: string | null
  className?: string
}) {
  const body = (
    <>
      <span className="relative block aspect-square overflow-hidden rounded-full bg-ground-raise shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] transition-transform duration-[400ms] ease-out-quint group-hover/artist:-translate-y-1">
        <AlbumCover url={coverUrl} className="size-full" />
      </span>
      <b className="mt-2.5 block truncate text-center font-semibold text-[14px] text-ink">{name}</b>
      {subtitle ? <span className="mt-0.5 block truncate text-center text-[13px] text-ink-3">{subtitle}</span> : null}
    </>
  )
  return to ? (
    <Link to={to} className={cn('group/artist block min-w-0', className)}>
      {body}
    </Link>
  ) : (
    <div className={cn('group/artist min-w-0', className)}>{body}</div>
  )
}
