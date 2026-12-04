import type { MusicDiscoveryInput, MusicDiscoveryRange, MusicGenre, MusicSearchItem } from '@shared/types'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { AlbumCard, AlbumGrid, AlbumGridSkeleton, MusicHeader, musicTabPaths } from '@/components/music/music-chrome'
import { albumPath } from '@/components/music/music-format'
import { ClearFilters, EmptyList, FilterBar, FilterMenu, Segments } from '@/components/title/films-chrome'
import { Rail } from '@/components/title/poster'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryAlbums, useSavedAlbums } from '@/hooks/use-music-queries'
import { useMusicDiscovery } from '@/hooks/use-resource-queries'
import { usePlayAlbum } from '@/routes/music'

const DISCOVER_KINDS = ['all', 'albums', 'songs'] as const
type DiscoverKind = (typeof DISCOVER_KINDS)[number]
const PERIODS = ['week', 'month', 'year', 'all_time'] as const satisfies readonly MusicDiscoveryRange[]
const PERIOD_LABELS = { week: 'thisWeek', month: 'thisMonth', year: 'thisYear', all_time: 'allTime' } as const
const GENRES = [
  'rock',
  'pop',
  'electronic',
  'hip-hop',
  'jazz',
  'classical',
  'metal',
] as const satisfies readonly MusicGenre[]
/** The genres that get a rail of their own on the opening page. */
const RAIL_GENRES = ['rock', 'electronic', 'hip-hop'] as const satisfies readonly MusicGenre[]
const FIRST_YEAR = 1950
const RAIL_SIZE = 20
const GRID_SIZE = 24

type Discovery = Omit<MusicDiscoveryInput, 'page' | 'pageSize'>

/**
 * Music → Discover, laid out like Films & Series → Discover: ListenBrainz charts and MusicBrainz
 * albums as rails; choosing any filter turns them into one grid. Every filter lives in the URL.
 */
export function MusicDiscoverPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const kind = pick(params.get('kind'), DISCOVER_KINDS, 'all')
  const songs = kind === 'songs'
  // The catalogue lists albums only, so songs browse the charts alone.
  const genre = songs ? '' : pick(params.get('genre'), [...GENRES, ''] as const, '')
  const year = songs ? '' : /^(19|20)\d{2}$/.test(params.get('year') ?? '') ? (params.get('year') ?? '') : ''
  const period = pick(params.get('period'), [...PERIODS, ''] as const, '')
  const catalogue = Boolean(genre || year)
  const grid = Boolean(catalogue || period)

  function update(key: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && !(key === 'kind' && value === 'all')) next.set(key, value)
        else next.delete(key)
        if (key === 'kind' && value === 'songs') {
          next.delete('genre')
          next.delete('year')
        }
        // The catalogue has no periods.
        if ((key === 'genre' || key === 'year') && value) next.delete('period')
        return next
      },
      { replace: true },
    )
  }

  const thisYear = new Date().getFullYear()
  const clearTo = kind === 'all' ? musicTabPaths.discover : `${musicTabPaths.discover}?kind=${kind}`
  const discovery: Discovery = catalogue
    ? {
        mode: 'genre',
        range: 'week',
        chartType: 'albums',
        genre: genre || undefined,
        year: year || undefined,
        releaseType: 'album',
      }
    : { mode: 'popular', range: period || 'week', chartType: songs ? 'tracks' : 'albums', releaseType: 'album' }

  return (
    <>
      <MusicHeader tab="discover" />
      <FilterBar count={t('musicFromCatalog')}>
        <Segments
          label={t('type')}
          value={kind}
          options={[
            { value: 'all', label: t('all') },
            { value: 'albums', label: t('musicViewAlbums') },
            { value: 'songs', label: t('musicViewSongs') },
          ]}
          onChange={(value) => update('kind', value)}
        />
        {songs ? null : (
          <FilterMenu
            label={t('musicGenreFilter')}
            anyLabel={t('all')}
            value={genre}
            options={GENRES.map((value) => ({ value, label: t(`musicGenre.${value}`) }))}
            onChange={(value) => update('genre', value)}
          />
        )}
        {songs ? null : (
          <FilterMenu
            label={t('year')}
            anyLabel={t('all')}
            value={year}
            options={Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, index) => {
              const value = String(thisYear - index)
              return { value, label: value }
            })}
            onChange={(value) => update('year', value)}
            className="max-sm:hidden"
          />
        )}
        {catalogue ? null : (
          <FilterMenu
            label={t('musicPeriod')}
            anyLabel={t('filmsSortDefault')}
            value={period}
            options={PERIODS.map((value) => ({ value, label: t(PERIOD_LABELS[value]) }))}
            onChange={(value) => update('period', value)}
          />
        )}
        {grid ? <ClearFilters to={clearTo} label={t('filmsClearFilters')} /> : null}
      </FilterBar>
      {grid ? <DiscoverGrid discovery={discovery} /> : <DiscoverRails kind={kind} thisYear={String(thisYear)} />}
    </>
  )
}

interface Chart {
  key: string
  title: string
  /** Where "All" goes: the same chart as a grid. */
  more: string
  discovery: Discovery
}

function chartsFor(kind: DiscoverKind, thisYear: string, t: (key: string) => string): Chart[] {
  const more = (query: Record<string, string>) => `${musicTabPaths.discover}?${new URLSearchParams(query)}`
  const popular = (chartType: 'albums' | 'tracks', range: MusicDiscoveryRange): Chart => ({
    key: `${chartType}-${range}`,
    title: t(`${chartType === 'tracks' ? 'musicChartSongs' : 'musicChartAlbums'}.${range}`),
    more: more({ kind: chartType === 'tracks' ? 'songs' : 'albums', period: range }),
    discovery: { mode: 'popular', range, chartType, releaseType: 'album' },
  })
  const newThisYear: Chart = {
    key: `year-${thisYear}`,
    title: t('musicNewThisYear'),
    more: more({ year: thisYear }),
    discovery: { mode: 'genre', range: 'week', chartType: 'albums', year: thisYear, releaseType: 'album' },
  }
  const ofGenre = (genre: MusicGenre): Chart => ({
    key: `genre-${genre}`,
    title: t(`musicGenre.${genre}`),
    more: more({ genre }),
    discovery: { mode: 'genre', range: 'week', chartType: 'albums', genre, releaseType: 'album' },
  })
  switch (kind) {
    case 'albums':
      return [...PERIODS.map((range) => popular('albums', range)), newThisYear]
    case 'songs':
      return PERIODS.map((range) => popular('tracks', range))
    default:
      return [popular('albums', 'week'), popular('tracks', 'week'), newThisYear, ...RAIL_GENRES.map(ofGenre)]
  }
}

function DiscoverRails({ kind, thisYear }: { kind: DiscoverKind; thisYear: string }) {
  const { t } = useTranslation()
  const marks = useDiscoverMarks()
  return (
    <div className="pb-14">
      {chartsFor(kind, thisYear, t).map((chart) => (
        <ChartRail key={chart.key} chart={chart} marks={marks} />
      ))}
    </div>
  )
}

function ChartRail({ chart, marks }: { chart: Chart; marks: DiscoverMarks }) {
  const { t } = useTranslation()
  const query = useMusicDiscovery({ ...chart.discovery, pageSize: RAIL_SIZE })
  const items = query.data?.pages[0]?.results ?? []
  if (!query.isLoading && items.length === 0) return null
  return (
    <Rail
      title={chart.title}
      action={
        <Link to={chart.more} className="font-semibold text-[14px] text-ink-2 hover:text-ink">
          {t('filmsAll')}
        </Link>
      }
    >
      {query.isLoading
        ? Array.from({ length: 8 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
            <div key={index} className="w-[168px] flex-none">
              <Skeleton className="aspect-square w-full rounded-[10px] bg-glass" />
              <Skeleton className="mt-2.5 h-4 w-3/4 bg-glass" />
            </div>
          ))
        : items.map((item) => (
            <DiscoverCard key={item.mediaKey} item={item} marks={marks} className="w-[168px] flex-none snap-start" />
          ))}
    </Rail>
  )
}

function DiscoverGrid({ discovery }: { discovery: Discovery }) {
  const { t } = useTranslation()
  const marks = useDiscoverMarks()
  const query = useMusicDiscovery({ ...discovery, pageSize: GRID_SIZE })
  const items = query.data?.pages.flatMap((page) => page.results) ?? []
  const sentinel = useRef<HTMLDivElement | null>(null)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query

  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasNextPage) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !isFetchingNextPage) void fetchNextPage()
      },
      { rootMargin: '480px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  if (query.isPending) return <AlbumGridSkeleton count={18} />
  if (query.error) return <EmptyList>{t('musicDiscoverFailed')}</EmptyList>
  if (items.length === 0) return <EmptyList>{t('musicDiscoverNoMatch')}</EmptyList>
  return (
    <>
      <AlbumGrid label={t('filmsTabDiscover')}>
        {items.map((item) => (
          <DiscoverCard key={item.mediaKey} item={item} marks={marks} />
        ))}
      </AlbumGrid>
      <div ref={sentinel} className="flex min-h-10 items-center justify-center pb-10 text-[13px] text-ink-3">
        {isFetchingNextPage ? t('loadingMore') : hasNextPage ? null : t('noMoreMedia')}
      </div>
    </>
  )
}

interface DiscoverMarks {
  held: Set<string>
  saved: ReturnType<typeof useSavedAlbums>
  playAlbum: ReturnType<typeof usePlayAlbum>
}

/** What a card marks: whether the drive holds the album, and whether the member likes it. */
function useDiscoverMarks(): DiscoverMarks {
  const library = useLibraryAlbums()
  return {
    held: new Set((library.data ?? []).map((album) => album.mediaKey)),
    saved: useSavedAlbums(),
    playAlbum: usePlayAlbum(),
  }
}

/** An album, or a song shown by its album's cover and linking to that album. */
function DiscoverCard({ item, marks, className }: { item: MusicSearchItem; marks: DiscoverMarks; className?: string }) {
  const { t } = useTranslation()
  const isTrack = item.resourceType === 'recording'
  const albumKey = isTrack ? item.releaseMediaKey : `musicbrainz:release-group:${item.releaseGroupMbid}`
  const held = !isTrack && marks.held.has(albumKey)
  const caption = [item.artist, isTrack ? null : item.releaseYear, held ? t('musicInLibrary') : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <AlbumCard
      to={albumPath(isTrack ? item.releaseMediaKey : item.mediaKey)}
      title={item.title}
      subtitle={caption || null}
      coverUrl={item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl}
      liked={isTrack ? undefined : marks.saved.has(item.mediaKey)}
      onLike={isTrack ? undefined : () => marks.saved.toggle(item.mediaKey)}
      onPlay={held ? () => void marks.playAlbum(albumKey) : undefined}
      className={className}
    />
  )
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
