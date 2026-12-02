import type { MediaDiscoverSort, MediaGenre, MediaKind, MediaSearchItem } from '@shared/types'
import { CircleCheck, Heart, RotateCcw, Star } from 'lucide-react'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { toast } from 'sonner'
import { ToolbarSelect, ToolbarSpacer } from '@/components/app-shell/page-header'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type MediaStatus, useLibrary } from '@/contexts/library'
import { cn } from '@/lib/utils'

const mediaSkeletonKeys = [
  'media-skeleton-1',
  'media-skeleton-2',
  'media-skeleton-3',
  'media-skeleton-4',
  'media-skeleton-5',
  'media-skeleton-6',
]

export function MediaRail({
  title,
  subtitle,
  items,
  moreTo,
  loading,
}: {
  title: string
  subtitle: string
  items: MediaSearchItem[]
  moreTo?: string
  loading?: boolean
}) {
  const { t } = useTranslation()

  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-semibold text-xl">{title}</h2>
          <p className="mt-1 text-muted-foreground text-sm">{subtitle}</p>
        </div>
        {moreTo ? (
          <Link
            to={moreTo}
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'shrink-0 rounded-full')}
          >
            {t('viewAll')}
          </Link>
        ) : null}
      </div>
      <div className="airkino-x-scroll -mx-4 flex gap-4 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        {loading
          ? mediaSkeletonKeys.map((key) => (
              <div key={`${title}-${key}`} className="w-[150px] shrink-0 sm:w-[190px] md:w-[210px] 2xl:w-[230px]">
                <Skeleton className="aspect-[2/3] rounded-xl" />
              </div>
            ))
          : items.map((item) => (
              <div
                key={`rail-${title}-${item.kind}-${item.id}`}
                className="w-[150px] shrink-0 sm:w-[190px] md:w-[210px] 2xl:w-[230px]"
              >
                <MediaCard item={item} />
              </div>
            ))}
        {!loading && items.length === 0 ? (
          <Card className="flex min-h-64 min-w-full items-center justify-center p-8 text-muted-foreground">
            {t('noMedia')}
          </Card>
        ) : null}
      </div>
    </section>
  )
}

export function FilterBar({
  compact = false,
  mode,
  resultCount,
}: {
  compact?: boolean
  mode: 'discover' | MediaKind | 'animation' | 'library'
  resultCount: number
}) {
  const { t } = useTranslation()
  const copy =
    mode === 'library'
      ? t('libraryOnly')
      : mode === 'discover'
        ? t('mixedDiscoveryWall')
        : mode === 'movie'
          ? t('moviesOnly')
          : mode === 'animation'
            ? t('animationsOnly')
            : t('seriesOnly')

  return (
    <div
      className={compact ? '' : 'mb-5 flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between'}
    >
      <div className="flex items-center gap-3">
        <Badge variant="secondary" className="h-8 rounded-full px-3 font-semibold">
          {resultCount} {t('titles')}
        </Badge>
        <span className="text-muted-foreground text-sm">{copy}</span>
      </div>
    </div>
  )
}

const currentYear = new Date().getFullYear()
const yearOptions = Array.from({ length: currentYear - 1899 }, (_, index) => String(currentYear - index))

/** The browse filters of a movie, series or animation page, laid out for the page header toolbar. */
export function MediaDiscoverToolbar({
  kind,
  genres,
  sortBy,
  genreId,
  originCountry,
  year,
  ratingGte,
  canReset,
  onSortByChange,
  onGenreIdChange,
  onOriginCountryChange,
  onYearChange,
  onRatingGteChange,
  onReset,
}: {
  kind: MediaKind
  genres: MediaGenre[]
  sortBy: MediaDiscoverSort
  genreId?: number
  originCountry?: string
  year: string
  ratingGte?: number
  canReset: boolean
  onSortByChange: (value: MediaDiscoverSort) => void
  onGenreIdChange: (value: number | undefined) => void
  onOriginCountryChange: (value: string | undefined) => void
  onYearChange: (value: string) => void
  onRatingGteChange: (value: number | undefined) => void
  onReset: () => void
}) {
  const { t } = useTranslation()
  const genreOptions = [
    { label: t('all'), value: 'all' },
    ...genres.map((genre) => ({ label: genre.name, value: String(genre.id) })),
  ]
  const ratingOptions = [
    { label: t('anyValue'), value: 'all' },
    ...['5', '6', '7', '8'].map((value) => ({ label: `${value}+`, value })),
  ]

  return (
    <>
      <ToolbarSelect
        label={t('sort')}
        value={sortBy}
        options={getSortOptions(kind, t)}
        onValueChange={onSortByChange}
        changed={sortBy !== 'popularity.desc'}
      />
      <ToolbarSelect
        label={t('genre')}
        value={genreId ? String(genreId) : 'all'}
        options={genreOptions}
        onValueChange={(value) => onGenreIdChange(value === 'all' ? undefined : Number(value))}
        changed={genreId !== undefined}
      />
      <ToolbarSelect
        label={t('country')}
        value={originCountry ?? 'all'}
        options={getCountryOptions(t)}
        onValueChange={(value) => onOriginCountryChange(value === 'all' ? undefined : value)}
        changed={originCountry !== undefined}
      />
      <ToolbarSelect
        label={t('year')}
        value={year || 'all'}
        options={[{ label: t('all'), value: 'all' }, ...yearOptions.map((value) => ({ label: value, value }))]}
        onValueChange={(value) => onYearChange(value === 'all' ? '' : value)}
        changed={year.length > 0}
      />
      <ToolbarSelect
        label={t('rating')}
        value={ratingGte ? String(ratingGte) : 'all'}
        options={ratingOptions}
        onValueChange={(value) => onRatingGteChange(value === 'all' ? undefined : Number(value))}
        changed={ratingGte !== undefined}
      />
      <ToolbarSpacer />
      {canReset ? (
        <Button type="button" variant="link" className="h-[34px] shrink-0 gap-1.5 px-1" onClick={onReset}>
          <RotateCcw data-icon="inline-start" />
          {t('resetFilters')}
        </Button>
      ) : null}
    </>
  )
}

function getSortOptions(kind: MediaKind, t: ReturnType<typeof useTranslation>['t']) {
  return [
    { value: 'popularity.desc' as const, label: t('sortByPopularity') },
    {
      value: kind === 'movie' ? ('primary_release_date.desc' as const) : ('first_air_date.desc' as const),
      label: t('sortByNewest'),
    },
    { value: 'vote_average.desc' as const, label: t('sortByRating') },
  ]
}

function getCountryOptions(t: ReturnType<typeof useTranslation>['t']) {
  return [
    { label: t('all'), value: 'all' },
    { label: t('countryCN'), value: 'CN' },
    { label: t('countryDE'), value: 'DE' },
    { label: t('countryFR'), value: 'FR' },
    { label: t('countryGB'), value: 'GB' },
    { label: t('countryHK'), value: 'HK' },
    { label: t('countryIN'), value: 'IN' },
    { label: t('countryJP'), value: 'JP' },
    { label: t('countryKR'), value: 'KR' },
    { label: t('countryTH'), value: 'TH' },
    { label: t('countryTW'), value: 'TW' },
    { label: t('countryUS'), value: 'US' },
  ]
}

export function MediaWall({ items, loading }: { items: MediaSearchItem[]; loading: boolean }) {
  const { t } = useTranslation()

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
        {mediaSkeletonKeys.map((key) => (
          <div key={key} className="flex flex-col gap-3">
            <Skeleton className="aspect-[2/3] rounded-xl" />
            <Skeleton className="mx-1 h-4 w-2/3" />
            <Skeleton className="mx-1 h-3 w-1/2" />
          </div>
        ))}
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <Card className="flex min-h-80 items-center justify-center p-8 text-muted-foreground">{t('noMatchedMedia')}</Card>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
      {items.map((item) => (
        <MediaCard key={`${item.kind}-${item.id}`} item={item} />
      ))}
    </div>
  )
}

function MediaCard({ item }: { item: MediaSearchItem }) {
  const { t } = useTranslation()
  const { getMediaStatus, setMediaStatus } = useLibrary()
  const status = getMediaStatus(item)
  const detailPath = item.kind === 'movie' ? `/movies/${item.id}` : `/series/${item.id}`
  const primaryGenre = item.genres[0]

  async function handleStatusChange(nextStatus: MediaStatus) {
    try {
      await setMediaStatus(item, nextStatus)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaStatusToggleFailed'))
    }
  }

  function handleStatusTriggerClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
  }

  return (
    <Card className="group gap-0 overflow-visible bg-transparent p-0 ring-0">
      <CardContent
        data-theme="dark"
        className="relative aspect-[2/3] overflow-hidden rounded-xl bg-card p-0 shadow-[0_18px_38px_color-mix(in_srgb,var(--shade)_18%,transparent)] ring-1 ring-foreground/10 transition duration-300 group-hover:-translate-y-1 group-hover:shadow-[0_28px_58px_color-mix(in_srgb,var(--shade)_28%,transparent)]"
      >
        {item.posterUrl ? (
          <img
            src={item.posterUrl}
            alt={`${item.title} poster`}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">{t('noPoster')}</div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-shade via-shade/18 to-transparent opacity-92" />
        <Link to={detailPath} state={{ media: item }} aria-label={item.title} className="absolute inset-0 z-10" />
        <div className="absolute top-2 right-2 z-30">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  onPointerDown={handleStatusTriggerClick}
                  onClick={handleStatusTriggerClick}
                  aria-label={t('mediaStatus')}
                  title={t('mediaStatus')}
                  className={cn(
                    'flex size-10 items-center justify-center text-ink/88 drop-shadow-[0_2px_6px_color-mix(in_srgb,var(--shade)_55%,transparent)] transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-transparent md:group-hover:opacity-100',
                    status === 'none' && 'opacity-100 hover:text-brand md:opacity-0',
                    status === 'saved' && 'text-brand opacity-100',
                    status === 'watched' && 'text-ready opacity-100',
                  )}
                >
                  <MediaStatusIcon status={status} />
                </button>
              }
            />
            <DropdownMenuContent align="end" className="w-40" onClick={(event) => event.stopPropagation()}>
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation()
                  void handleStatusChange('saved')
                }}
              >
                <Heart className={cn(status === 'saved' && 'fill-brand text-brand')} />
                {t('saveToLibrary')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation()
                  void handleStatusChange('watched')
                }}
              >
                <CircleCheck className={cn(status === 'watched' && 'fill-ready text-ground')} />
                {t('markWatched')}
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={(event) => {
                  event.stopPropagation()
                  void handleStatusChange('none')
                }}
                disabled={status === 'none'}
              >
                <RotateCcw />
                {t('clearMediaStatus')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-4 text-ink">
          <div className="mb-2 flex items-center gap-2 text-ink/72 text-xs">
            {primaryGenre ? (
              <Badge variant="secondary" className="bg-ink/14 text-ink backdrop-blur">
                {primaryGenre}
              </Badge>
            ) : null}
            <span>{item.releaseYear ?? t('unknown')}</span>
          </div>
          <h2 className="line-clamp-2 text-balance font-semibold text-base leading-tight drop-shadow sm:text-xl">
            {item.originalTitle}
          </h2>
        </div>
      </CardContent>
      <CardContent className="px-1 pt-3">
        <div className="flex items-center justify-between gap-2 text-muted-foreground text-sm">
          <Tooltip>
            <TooltipTrigger className="min-w-0">
              <span className="block truncate text-left">{item.title}</span>
            </TooltipTrigger>
            <TooltipContent>{item.title}</TooltipContent>
          </Tooltip>
          <span className="flex shrink-0 items-center gap-1 font-medium text-foreground">
            <Star className="size-3.5 fill-in-flight text-in-flight" />
            {item.rating ? item.rating.toFixed(1) : 'NR'}
          </span>
        </div>
      </CardContent>
    </Card>
  )
}

function MediaStatusIcon({ status }: { status: MediaStatus }) {
  if (status === 'watched') return <CircleCheck className="size-6 fill-ready text-ground" />
  return <Heart className={cn('size-6', status === 'saved' && 'fill-brand text-brand')} />
}
