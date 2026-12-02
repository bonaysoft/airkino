import type {
  BookDiscoveryInput,
  BookDiscoveryMode,
  BookSearchItem,
  BookTrendingPeriod,
  LibraryKind,
  LibraryResourceInput,
  MusicAlbumDetails,
  MusicAlbumSearchItem,
  MusicChartType,
  MusicDiscoveryInput,
  MusicDiscoveryMode,
  MusicDiscoveryRange,
  MusicFavoriteTrackInput,
  MusicGenre,
  MusicReleaseKind,
  MusicReleaseType,
  MusicSearchItem,
  MusicTrackSearchItem,
} from '@shared/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BookOpen,
  CalendarDays,
  CircleCheck,
  Disc3,
  Download,
  Heart,
  Languages,
  ListMusic,
  LoaderCircle,
  RotateCcw,
  Search,
} from 'lucide-react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useOutletContext, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHeader, SegmentedControl, ToolbarDivider, ToolbarSelect } from '@/components/app-shell/page-header'
import type { AppOutletContext } from '@/components/app-shell/types'
import { RequestButton } from '@/components/requests/request-composer'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { type MediaStatus, useLibrary } from '@/contexts/library'
import { useReleaseSearchTasks } from '@/contexts/release-search-tasks'
import { useBookDetails, useBookSearch, useMusicAlbumDetails, useMusicSearch } from '@/hooks/use-resource-queries'
import {
  getFavoriteSongs,
  listMusicCollections,
  removeMusicCollection,
  saveMusicAlbum,
  setFavoriteSong,
} from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { getBookReleaseSearchContext } from '@/lib/release-search-context'
import {
  compareResourceTitle,
  getResourceSearchSort,
  getResourceSearchSortOptions,
  parseResourceYear,
  type ResourceSearchSort,
} from '@/lib/resource-search-sort'
import { cn } from '@/lib/utils'

type ResourceKind = Extract<LibraryKind, 'music' | 'book'>

const resourceSkeletonKeys = [
  'resource-skeleton-1',
  'resource-skeleton-2',
  'resource-skeleton-3',
  'resource-skeleton-4',
  'resource-skeleton-5',
  'resource-skeleton-6',
]

const RESOURCE_PAGE_SIZE = 30
const currentYear = new Date().getFullYear()
const musicYearOptions = Array.from({ length: currentYear - 1949 }, (_, index) => String(currentYear - index))

const bookSubjectOptions = ['fiction', 'fantasy', 'romance', 'science_fiction', 'business', 'history', 'biography']
const musicGenreOptions: MusicGenre[] = ['rock', 'jazz', 'electronic', 'hip-hop', 'classical', 'pop', 'metal']

export function MusicPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  const query = searchParams.get('q')?.trim() ?? ''
  const mode = getMusicModeParam(searchParams.get('mode'))
  const range = getMusicRangeParam(searchParams.get('range'))
  const chartType = getMusicChartTypeParam(searchParams.get('chart'))
  const genre = getMusicGenreParam(searchParams.get('genre'))
  const releaseType = getMusicReleaseTypeParam(searchParams.get('type'))
  const year = getYearParam(searchParams.get('year'))
  const sort = getResourceSearchSort(searchParams.get('sort'))
  const discovery = useMemo(
    () => ({ mode, range, chartType, genre, releaseType, year, pageSize: RESOURCE_PAGE_SIZE }),
    [chartType, genre, mode, range, releaseType, year],
  )
  const search = useMusicSearch(query, discovery)
  const rawItems = search.data?.pages.flatMap((page) => page.results) ?? []
  const items = query ? sortMusicSearchResults(rawItems, sort) : rawItems

  useEffect(() => {
    if (search.error) toast.error(search.error instanceof Error ? search.error.message : t('searchFailed'))
  }, [search.error, t])

  useInfiniteResourceLoader(loadMoreRef, search.hasNextPage, search.isFetchingNextPage, search.fetchNextPage)

  function updateMusicDiscovery(nextInput: Partial<Omit<typeof discovery, 'pageSize'>>) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      const nextMode = nextInput.mode ?? mode
      const nextRange = nextInput.range ?? range
      const nextChartType = nextInput.chartType ?? chartType
      const nextGenre = nextInput.genre ?? genre
      const nextReleaseType = nextInput.releaseType ?? releaseType
      const nextYear = nextInput.year ?? year
      if (nextMode === 'popular') next.delete('mode')
      else next.set('mode', nextMode)
      if (nextRange === 'all_time') next.delete('range')
      else next.set('range', nextRange)
      if (nextChartType === 'albums') next.delete('chart')
      else next.set('chart', nextChartType)
      if (nextGenre) next.set('genre', nextGenre)
      else next.delete('genre')
      if (nextReleaseType === 'album') next.delete('type')
      else next.set('type', nextReleaseType)
      if (nextYear) next.set('year', nextYear)
      else next.delete('year')
      return next
    })
  }

  return (
    <ResourceSearchPage
      title={t('music')}
      toolbar={
        query ? null : (
          <MusicToolbar
            mode={mode}
            range={range}
            chartType={chartType}
            genre={genre}
            releaseType={releaseType}
            year={year}
            onChange={updateMusicDiscovery}
          />
        )
      }
      emptyTitle={t('searchMusic')}
      emptyDescription={t('searchMusicDescription')}
      query={query}
      loading={search.isLoading}
      loadingMore={search.isFetchingNextPage}
      hasNextPage={search.hasNextPage}
      loadMoreRef={loadMoreRef}
      items={items.map((item) => ({
        key: item.mediaKey,
        node: item.resourceType === 'recording' ? <MusicTrackCard item={item} /> : <MusicAlbumCard item={item} />,
      }))}
      filters={
        query ? (
          <ResourceSearchSortBar
            value={sort}
            onChange={(value) => updateSearchParam(setSearchParams, 'sort', value === 'best' ? undefined : value)}
          />
        ) : null
      }
    />
  )
}

export function BooksPage() {
  const { t } = useTranslation()
  const [searchParams, setSearchParams] = useSearchParams()
  const loadMoreRef = useRef<HTMLDivElement | null>(null)
  const query = searchParams.get('q')?.trim() ?? ''
  const mode = getBookModeParam(searchParams.get('mode'))
  const period = getBookPeriodParam(searchParams.get('period'))
  const subject = getBookSubjectParam(searchParams.get('subject'))
  const sort = getResourceSearchSort(searchParams.get('sort'))
  const discovery = useMemo(() => ({ mode, period, subject, pageSize: RESOURCE_PAGE_SIZE }), [mode, period, subject])
  const search = useBookSearch(query, discovery)
  const rawItems = search.data?.pages.flatMap((page) => page.results) ?? []
  const items = query ? sortBookSearchResults(rawItems, sort) : rawItems

  useEffect(() => {
    if (search.error) toast.error(search.error instanceof Error ? search.error.message : t('searchFailed'))
  }, [search.error, t])

  useInfiniteResourceLoader(loadMoreRef, search.hasNextPage, search.isFetchingNextPage, search.fetchNextPage)

  function updateDiscovery(nextInput: Partial<Omit<BookDiscoveryInput, 'page' | 'pageSize'>>) {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      const nextMode = nextInput.mode ?? mode
      const nextPeriod = nextInput.period ?? period
      const nextSubject = nextInput.subject ?? subject
      if (nextMode === 'trending') next.delete('mode')
      else next.set('mode', nextMode)
      if (nextPeriod === 'daily') next.delete('period')
      else next.set('period', nextPeriod)
      if (nextSubject) next.set('subject', nextSubject)
      else next.delete('subject')
      return next
    })
  }

  return (
    <ResourceSearchPage
      title={t('books')}
      toolbar={query ? null : <BookToolbar mode={mode} period={period} subject={subject} onChange={updateDiscovery} />}
      emptyTitle={t('searchBooks')}
      emptyDescription={t('searchBooksDescription')}
      query={query}
      loading={search.isLoading}
      loadingMore={search.isFetchingNextPage}
      hasNextPage={search.hasNextPage}
      loadMoreRef={loadMoreRef}
      items={items.map((item) => ({ key: item.mediaKey, node: <BookCard item={item} /> }))}
      filters={
        query ? (
          <ResourceSearchSortBar
            value={sort}
            onChange={(value) => updateSearchParam(setSearchParams, 'sort', value === 'best' ? undefined : value)}
          />
        ) : null
      }
    />
  )
}

function ResourceSearchSortBar({
  value,
  onChange,
}: {
  value: ResourceSearchSort
  onChange: (value: ResourceSearchSort) => void
}) {
  const { t } = useTranslation()
  const sortOptions = getResourceSearchSortOptions(t)

  return (
    <div className="mb-5 flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-end sm:justify-between">
      <Badge variant="secondary" className="h-8 rounded-full px-3 font-semibold">
        {t('searchResults')}
      </Badge>
      <div className="min-w-0 sm:w-48">
        <span className="mb-1 block font-medium text-muted-foreground text-xs">{t('sort')}</span>
        <Select
          items={sortOptions}
          value={value}
          onValueChange={(nextValue) => onChange(getResourceSearchSort(nextValue))}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            <SelectGroup>
              {sortOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

function updateSearchParam(
  setSearchParams: ReturnType<typeof useSearchParams>[1],
  key: string,
  value: string | undefined,
) {
  setSearchParams((current) => {
    const next = new URLSearchParams(current)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  })
}

function sortMusicSearchResults(items: MusicSearchItem[], sort: ResourceSearchSort) {
  if (sort === 'best') return items

  return [...items].sort((left, right) => {
    if (sort === 'title') return compareResourceTitle(left.title, right.title)

    const leftYear = parseResourceYear(left.resourceType === 'recording' ? null : left.releaseYear)
    const rightYear = parseResourceYear(right.resourceType === 'recording' ? null : right.releaseYear)
    const yearComparison = sort === 'newest' ? rightYear - leftYear : leftYear - rightYear
    return yearComparison || compareResourceTitle(left.title, right.title)
  })
}

function sortBookSearchResults(items: BookSearchItem[], sort: ResourceSearchSort) {
  if (sort === 'best') return items

  return [...items].sort((left, right) => {
    if (sort === 'title') return compareResourceTitle(left.title, right.title)

    const leftYear = left.firstPublishYear ?? 0
    const rightYear = right.firstPublishYear ?? 0
    const yearComparison = sort === 'newest' ? rightYear - leftYear : leftYear - rightYear
    return yearComparison || compareResourceTitle(left.title, right.title)
  })
}

function ResourceSearchPage({
  title,
  toolbar,
  emptyTitle,
  emptyDescription,
  query,
  loading,
  loadingMore,
  hasNextPage,
  loadMoreRef,
  items,
  filters,
}: {
  title: string
  toolbar: ReactNode
  emptyTitle: string
  emptyDescription: string
  query: string
  loading: boolean
  loadingMore: boolean
  hasNextPage: boolean
  loadMoreRef: RefObject<HTMLDivElement | null>
  items: { key: string; node: ReactNode }[]
  filters: ReactNode
}) {
  const { t } = useTranslation()

  return (
    <>
      <PageHeader title={title} toolbar={toolbar} />
      <div className="mx-auto w-full min-w-0 max-w-[1680px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        {filters}

        {!query && !loading && items.length === 0 ? (
          <Card className="flex min-h-80 items-center justify-center p-8 text-center">
            <CardContent className="max-w-md px-0">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Search className="size-5" />
              </div>
              <h2 className="mt-4 font-semibold">{emptyTitle}</h2>
              <p className="mt-2 text-muted-foreground text-sm">{emptyDescription}</p>
            </CardContent>
          </Card>
        ) : null}

        {loading ? <ResourceGridSkeleton /> : null}
        {query && !loading && items.length === 0 ? (
          <Card className="flex min-h-80 items-center justify-center p-8 text-muted-foreground">
            {t('noMatchedMedia')}
          </Card>
        ) : null}
        {!loading && items.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
            {items.map((item) => (
              <div key={item.key}>{item.node}</div>
            ))}
          </div>
        ) : null}
        {!query || items.length > 0 ? (
          <div
            ref={loadMoreRef}
            className="mt-8 flex min-h-10 items-center justify-center text-muted-foreground text-sm"
          >
            {loadingMore ? t('loadingMore') : hasNextPage ? t('scrollToLoadMore') : t('noMoreMedia')}
          </div>
        ) : null}
      </div>
    </>
  )
}

function MusicToolbar({
  mode,
  range,
  chartType,
  genre,
  releaseType,
  year,
  onChange,
}: {
  mode: MusicDiscoveryMode
  range: MusicDiscoveryRange
  chartType: MusicChartType
  genre?: MusicGenre
  releaseType: MusicReleaseType
  year: string
  onChange: (next: Partial<Omit<MusicDiscoveryInput, 'page' | 'pageSize'>>) => void
}) {
  const { t } = useTranslation()
  const modeOptions: Array<{ value: MusicDiscoveryMode; label: string }> = [
    { value: 'popular', label: t('popular') },
    { value: 'genre', label: t('genreBrowse') },
  ]
  const rangeOptions: Array<{ value: MusicDiscoveryRange; label: string }> = [
    { value: 'all_time', label: t('allTime') },
    { value: 'year', label: t('thisYear') },
    { value: 'month', label: t('thisMonth') },
    { value: 'week', label: t('thisWeek') },
  ]
  const chartOptions: Array<{ value: MusicChartType; label: string }> = [
    { value: 'albums', label: t('albums') },
    { value: 'tracks', label: t('single') },
  ]
  const genreOptions = musicGenreOptions.map((value) => ({ value, label: t(`musicGenre.${value}`) }))
  const releaseTypeOptions: Array<{ value: MusicReleaseType; label: string }> = [
    { value: 'album', label: t('album') },
    { value: 'ep', label: 'EP' },
    { value: 'single', label: t('single') },
  ]
  const yearOptions = [{ value: 'all', label: t('all') }, ...musicYearOptions.map((value) => ({ value, label: value }))]

  return (
    <>
      {mode === 'popular' ? (
        <>
          <SegmentedControl
            label={t('chart')}
            value={chartType}
            options={chartOptions}
            onValueChange={(value) => onChange({ chartType: value })}
          />
          <ToolbarDivider />
        </>
      ) : null}
      <ToolbarSelect
        label={t('source')}
        value={mode}
        options={modeOptions}
        onValueChange={(value) => onChange({ mode: value })}
      />
      {mode === 'popular' ? (
        <ToolbarSelect
          label={t('range')}
          value={range}
          options={rangeOptions}
          onValueChange={(value) => onChange({ range: value })}
          changed={range !== 'all_time'}
        />
      ) : (
        <>
          <ToolbarSelect
            label={t('genre')}
            value={genre ?? 'rock'}
            options={genreOptions}
            onValueChange={(value) => onChange({ mode: 'genre', genre: value })}
          />
          <ToolbarSelect
            label={t('releaseType')}
            value={releaseType}
            options={releaseTypeOptions}
            onValueChange={(value) => onChange({ releaseType: value })}
            changed={releaseType !== 'album'}
          />
          <ToolbarSelect
            label={t('year')}
            value={year || 'all'}
            options={yearOptions}
            onValueChange={(value) => onChange({ year: value === 'all' ? '' : value })}
            changed={year.length > 0}
          />
        </>
      )}
    </>
  )
}

function BookToolbar({
  mode,
  period,
  subject,
  onChange,
}: {
  mode: BookDiscoveryMode
  period: BookTrendingPeriod
  subject?: string
  onChange: (next: Partial<Omit<BookDiscoveryInput, 'page' | 'pageSize'>>) => void
}) {
  const { t } = useTranslation()
  const modeOptions: Array<{ value: BookDiscoveryMode; label: string }> = [
    { value: 'trending', label: t('trending') },
    { value: 'subject', label: t('subject') },
  ]
  const periodOptions: Array<{ value: BookTrendingPeriod; label: string }> = [
    { value: 'daily', label: t('daily') },
    { value: 'weekly', label: t('weekly') },
    { value: 'monthly', label: t('monthly') },
    { value: 'yearly', label: t('yearly') },
  ]
  const subjectOptions = bookSubjectOptions.map((value) => ({ value, label: t(`bookSubject.${value}`) }))

  return (
    <>
      <SegmentedControl
        label={t('source')}
        value={mode}
        options={modeOptions}
        onValueChange={(value) => onChange({ mode: value })}
      />
      <ToolbarDivider />
      <ToolbarSelect
        label={t('period')}
        value={period}
        options={periodOptions}
        onValueChange={(value) => onChange({ period: value })}
        changed={period !== 'daily'}
      />
      <ToolbarSelect
        label={t('subject')}
        value={subject ?? 'fiction'}
        options={subjectOptions}
        onValueChange={(value) => onChange({ mode: 'subject', subject: value })}
      />
    </>
  )
}

function useInfiniteResourceLoader(
  loadMoreRef: RefObject<HTMLDivElement | null>,
  hasNextPage: boolean,
  isFetchingNextPage: boolean,
  fetchNextPage: () => Promise<unknown>,
) {
  useEffect(() => {
    const target = loadMoreRef.current
    if (!target || !hasNextPage) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !isFetchingNextPage) {
          void fetchNextPage()
        }
      },
      { rootMargin: '480px 0px' },
    )

    observer.observe(target)
    return () => observer.disconnect()
  }, [fetchNextPage, hasNextPage, isFetchingNextPage, loadMoreRef])
}

function getMusicRangeParam(value: string | null): MusicDiscoveryRange {
  if (value === 'week' || value === 'month' || value === 'year') return value
  return 'all_time'
}

function getMusicModeParam(value: string | null): MusicDiscoveryMode {
  if (value === 'genre') return 'genre'
  return 'popular'
}

function getMusicChartTypeParam(value: string | null): MusicChartType {
  if (value === 'tracks') return 'tracks'
  return 'albums'
}

function getMusicGenreParam(value: string | null): MusicGenre | undefined {
  if (!value) return undefined
  return musicGenreOptions.includes(value as MusicGenre) ? (value as MusicGenre) : undefined
}

function getMusicReleaseTypeParam(value: string | null): MusicReleaseType {
  if (value === 'ep' || value === 'single') return value
  return 'album'
}

function getYearParam(value: string | null): string {
  if (!value) return ''
  return /^\d{1,4}$/.test(value) ? value : ''
}

function getBookModeParam(value: string | null): BookDiscoveryMode {
  if (value === 'subject') return 'subject'
  return 'trending'
}

function getBookPeriodParam(value: string | null): BookTrendingPeriod {
  if (value === 'weekly' || value === 'monthly' || value === 'yearly') return value
  return 'daily'
}

function getBookSubjectParam(value: string | null): string | undefined {
  if (!value) return undefined
  return bookSubjectOptions.includes(value) ? value : undefined
}

export function MusicDetailPage() {
  const location = useLocation()
  const { key } = useParams()
  const { setTopbarOverride } = useOutletContext<AppOutletContext>()
  const { t } = useTranslation()
  const mediaKey = key ?? ''
  const details = useMusicAlbumDetails(mediaKey)
  const album = details.data ?? null
  const albumLibrary = useMusicAlbumLibrary(album ? { mediaKey: album.detailMediaKey } : null)
  const favoriteSongs = useFavoriteSongs()

  useEffect(() => {
    if (!album) return
    setTopbarOverride({
      pathname: location.pathname,
      title: album.title,
      subtitle: `${t('music')} / ${album.artist ?? album.releaseYear ?? t('unknown')}`,
    })
    return () => setTopbarOverride(null)
  }, [album, location.pathname, setTopbarOverride, t])

  if (details.isLoading) return <ResourceDetailSkeleton />
  if (!album)
    return <ResourceDetailError message={details.error instanceof Error ? details.error.message : t('mediaNotFound')} />

  const statusInput = { kind: 'music' as const, mediaKey: album.mediaKey }
  return (
    <ResourceDetailLayout
      kind="music"
      imageUrl={album.coverArt.frontUrl ?? album.coverArt.frontThumbnailUrl}
      title={album.title}
      subtitle={album.artist ?? t('unknown')}
      description={album.disambiguation}
      badges={[album.releaseYear, album.primaryType, album.country, ...album.secondaryTypes].filter(isString)}
      statusInput={statusInput}
      statusControl={
        <MusicAlbumLibraryButton
          saved={albumLibrary.saved}
          pending={albumLibrary.pending}
          onToggle={albumLibrary.toggle}
        />
      }
      actions={
        <>
          <RequestButton
            target={{ mediaKey: album.mediaKey, kind: 'music', title: album.title }}
            variant="secondary"
            className={heroRequestClassName}
          />
          <Button
            type="button"
            size="icon-lg"
            disabled
            className="size-11 rounded-xl shadow-lg shadow-primary/25"
            aria-label={t('downloadComingSoon')}
            title={t('downloadComingSoon')}
          >
            <Download />
          </Button>
        </>
      }
      meta={
        <>
          <ResourceFact
            icon={<CalendarDays />}
            label={t('releaseDate')}
            value={album.releaseDate ?? t('unknownDate')}
          />
          <ResourceFact icon={<Disc3 />} label={t('formats')} value={album.formats.join(', ') || t('unknown')} />
          <ResourceFact icon={<ListMusic />} label={t('tracks')} value={String(getTrackCount(album))} />
        </>
      }
      sections={
        <ResourceSection title={t('trackList')}>
          {album.media.length > 0 ? (
            <div className="space-y-4">
              {album.media.map((medium) => (
                <div key={medium.position} className="rounded-xl border p-4">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <h3 className="font-semibold text-sm">
                      {medium.title ?? medium.format ?? `${t('disc')} ${medium.position}`}
                    </h3>
                    <Badge variant="secondary">{medium.trackCount}</Badge>
                  </div>
                  <div className="space-y-2">
                    {medium.tracks.map((track) => {
                      const favoriteInput = toFavoriteTrackInput(album, medium.position, track.position)
                      return (
                        <div
                          key={`${medium.position}-${track.position}`}
                          className="grid grid-cols-[3rem_minmax(0,1fr)_4rem_auto] items-center gap-3 text-sm"
                        >
                          <span className="text-muted-foreground">{track.number ?? track.position}</span>
                          <span className="truncate">{track.title}</span>
                          <span className="text-right text-muted-foreground">{formatTrackLength(track.lengthMs)}</span>
                          <div className="flex items-center gap-1">
                            <FavoriteSongButton
                              selected={favoriteSongs.has(favoriteInput.mediaKey)}
                              pending={favoriteSongs.pendingMediaKey === favoriteInput.mediaKey}
                              onToggle={() => favoriteSongs.toggle(favoriteInput)}
                            />
                            <Button size="icon-sm" variant="ghost" disabled title={t('downloadComingSoon')}>
                              <Download />
                            </Button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyResourceSection />
          )}
        </ResourceSection>
      }
    />
  )
}

const heroRequestClassName =
  'h-11 rounded-xl border-0 bg-ink/12 px-3.5 text-ink backdrop-blur hover:bg-ink/22 hover:text-ink'

export function BookDetailPage() {
  const location = useLocation()
  const { key } = useParams()
  const { setTopbarOverride } = useOutletContext<AppOutletContext>()
  const { t } = useTranslation()
  const { startTask } = useReleaseSearchTasks()
  const mediaKey = key ?? ''
  const details = useBookDetails(mediaKey)
  const book = details.data ?? null

  useEffect(() => {
    if (!book) return
    setTopbarOverride({
      pathname: location.pathname,
      title: book.title,
      subtitle: `${t('book')} / ${book.authors.join(', ') || t('unknown')}`,
    })
    return () => setTopbarOverride(null)
  }, [book, location.pathname, setTopbarOverride, t])

  function openBookReleaseSearch(target: 'ebook' | 'audiobook') {
    if (!book) return
    startTask({
      ...getBookReleaseSearchContext(book, target),
      resultPath: `${location.pathname}/releases/${target}`,
      originPath: `${location.pathname}${location.search}`,
    })
  }

  if (details.isLoading) return <ResourceDetailSkeleton />
  if (!book)
    return <ResourceDetailError message={details.error instanceof Error ? details.error.message : t('mediaNotFound')} />

  const statusInput = { kind: 'book' as const, mediaKey: book.mediaKey }
  return (
    <ResourceDetailLayout
      kind="book"
      imageUrl={book.coverUrl}
      title={book.title}
      subtitle={book.authors.join(', ') || t('unknown')}
      description={book.description}
      badges={[book.firstPublishYear ? String(book.firstPublishYear) : null, ...book.languages].filter(isString)}
      statusInput={statusInput}
      actions={
        <>
          <RequestButton
            target={{ mediaKey: book.mediaKey, kind: 'book', title: book.title }}
            variant="secondary"
            className={heroRequestClassName}
          />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  size="icon-lg"
                  className="size-11 rounded-xl shadow-lg shadow-primary/25"
                  aria-label={t('searchDownloads')}
                  title={t('searchDownloads')}
                />
              }
            >
              <Search />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={() => openBookReleaseSearch('ebook')}>
                <Search />
                {t('ebook')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openBookReleaseSearch('audiobook')}>
                <Search />
                {t('audiobook')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      meta={
        <>
          <ResourceFact
            icon={<CalendarDays />}
            label={t('firstPublished')}
            value={book.firstPublishYear ? String(book.firstPublishYear) : t('unknownYear')}
          />
          <ResourceFact icon={<Languages />} label={t('language')} value={book.languages.join(', ') || t('unknown')} />
          <ResourceFact
            icon={<BookOpen />}
            label="ISBN"
            value={book.isbnCandidates.slice(0, 3).join(', ') || t('unknown')}
          />
        </>
      }
      sections={
        <ResourceSection title={t('editions')}>
          {book.editions.length > 0 ? (
            <div className="grid gap-3 md:grid-cols-2">
              {book.editions.slice(0, 12).map((edition) => (
                <Card key={edition.mediaKey} className="p-4">
                  <CardContent className="px-0">
                    <h3 className="line-clamp-2 font-semibold text-sm">{edition.title ?? book.title}</h3>
                    <div className="mt-2 text-muted-foreground text-xs">
                      {[edition.publishYear, edition.languages.join(', '), edition.openLibraryId]
                        .filter(Boolean)
                        .join(' / ')}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <EmptyResourceSection />
          )}
        </ResourceSection>
      }
    />
  )
}

function ResourceDetailLayout({
  kind,
  imageUrl,
  title,
  subtitle,
  description,
  badges,
  statusInput,
  statusControl,
  actions,
  meta,
  sections,
}: {
  kind: ResourceKind
  imageUrl: string | null | undefined
  title: string
  subtitle: string
  description: string | null
  badges: string[]
  statusInput: LibraryResourceInput
  statusControl?: ReactNode
  actions: ReactNode
  meta: ReactNode
  sections: ReactNode
}) {
  const { t } = useTranslation()
  const { getResourceStatus, setResourceStatus } = useLibrary()
  const status = getResourceStatus(statusInput)

  async function updateStatus(nextStatus: MediaStatus) {
    try {
      await setResourceStatus(statusInput, nextStatus)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaStatusToggleFailed'))
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1520px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
      <section className="overflow-hidden rounded-[28px] bg-ground-raise text-ink shadow-[0_30px_90px_color-mix(in_srgb,var(--shade)_28%,transparent)] sm:rounded-[34px]">
        <div className="relative">
          {imageUrl ? (
            <img
              src={imageUrl}
              alt=""
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-22 blur-2xl"
            />
          ) : null}
          <div className="absolute inset-0 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--ground-raise)_72%,transparent)_0%,var(--ground-raise)_82%)] lg:bg-[linear-gradient(90deg,var(--ground-raise)_0%,color-mix(in_srgb,var(--ground-raise)_94%,transparent)_34%,color-mix(in_srgb,var(--ground-raise)_74%,transparent)_72%,var(--ground-raise)_100%)]" />

          <div className="relative grid gap-5 p-4 sm:p-5 lg:min-h-[540px] lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-8 lg:p-8">
            <div className="grid grid-cols-[116px_minmax(0,1fr)] gap-4 sm:grid-cols-[156px_minmax(0,1fr)] lg:block">
              <div className="overflow-hidden rounded-[18px] bg-ink/8 shadow-[0_24px_60px_color-mix(in_srgb,var(--shade)_44%,transparent)] ring-1 ring-ink/14 sm:rounded-[24px] lg:rounded-[30px]">
                {imageUrl ? (
                  <img src={imageUrl} alt={`${title} cover`} className="aspect-[2/3] w-full object-cover" />
                ) : (
                  <div className="flex aspect-[2/3] items-center justify-center bg-ink/8 text-ink/66">
                    {kind === 'book' ? <BookOpen className="size-10" /> : <Disc3 className="size-10" />}
                  </div>
                )}
              </div>

              <div className="min-w-0 lg:hidden">
                <div className="flex items-start justify-between gap-2">
                  <Badge variant="secondary" className="gap-2 bg-ink/12 text-ink/82 backdrop-blur">
                    {kind === 'book' ? <BookOpen className="size-3.5" /> : <Disc3 className="size-3.5" />}
                    {kind === 'book' ? t('book') : t('music')}
                  </Badge>
                  {statusControl ?? <ResourceStatusButton kind={kind} status={status} onChange={updateStatus} />}
                </div>
                <h1 className="mt-4 text-balance font-semibold text-2xl leading-tight sm:text-4xl sm:leading-[0.98]">
                  {title}
                </h1>
                <p className="mt-3 line-clamp-2 text-sm text-ink/68">{subtitle}</p>
                <div className="mt-3 flex flex-wrap gap-2">{actions}</div>
              </div>
            </div>

            <div className="min-w-0 lg:pt-2">
              <div className="mb-8 hidden items-center justify-between gap-6 lg:flex">
                <Badge variant="secondary" className="gap-2 bg-ink/12 text-ink/82 backdrop-blur">
                  {kind === 'book' ? <BookOpen className="size-3.5" /> : <Disc3 className="size-3.5" />}
                  {kind === 'book' ? t('book') : t('music')}
                </Badge>
                <div className="flex shrink-0 items-center gap-2">
                  {statusControl ?? <ResourceStatusButton kind={kind} status={status} onChange={updateStatus} />}
                  {actions}
                </div>
              </div>

              <div className="hidden lg:block">
                <h1 className="max-w-4xl text-balance font-semibold text-4xl leading-none sm:text-5xl lg:text-6xl">
                  {title}
                </h1>
                <p className="mt-4 max-w-3xl text-lg text-ink/70">{subtitle}</p>
              </div>

              <div className="mt-5 flex flex-wrap gap-2 lg:mt-6">
                {badges.map((badge) => (
                  <Badge key={badge} variant="secondary" className="bg-ink/12 text-ink/76 backdrop-blur">
                    {badge}
                  </Badge>
                ))}
              </div>
              {description ? (
                <p className="mt-5 line-clamp-6 max-w-4xl text-ink/78 leading-7 sm:text-lg sm:leading-8 lg:line-clamp-7">
                  {description}
                </p>
              ) : null}
              <div className="mt-6 grid gap-3 md:grid-cols-3">{meta}</div>
            </div>
          </div>
        </div>
      </section>
      <div className="mt-7">{sections}</div>
    </div>
  )
}

function ResourceStatusButton({
  kind,
  status,
  onChange,
}: {
  kind: ResourceKind
  status: MediaStatus
  onChange: (nextStatus: MediaStatus) => Promise<void>
}) {
  const { t } = useTranslation()

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant={status === 'none' ? 'outline' : 'secondary'}
            size="icon-lg"
            className="size-11 shrink-0 rounded-xl border-ink/18 bg-ink/12 text-ink shadow-lg backdrop-blur hover:bg-ink/20 hover:text-ink"
            aria-label={t('mediaStatus')}
            title={t('mediaStatus')}
          />
        }
      >
        {status === 'watched' ? (
          <CircleCheck className="fill-ready text-ground" />
        ) : (
          <Heart className={cn(status === 'saved' && 'fill-brand text-brand')} />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => void onChange('saved')}>
          <Heart className={cn(status === 'saved' && 'fill-brand text-brand')} />
          {t('saveToLibrary')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void onChange('watched')}>
          <CircleCheck className={cn(status === 'watched' && 'fill-ready text-ground')} />
          {kind === 'music' ? t('markListened') : t('markRead')}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void onChange('none')} disabled={status === 'none'}>
          <RotateCcw />
          {t('clearMediaStatus')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function MusicAlbumCard({ item }: { item: MusicAlbumSearchItem }) {
  const library = useMusicAlbumLibrary(item)
  return (
    <ResourceCard
      kind="music"
      mediaKey={item.mediaKey}
      to={`/music/${encodeURIComponent(item.mediaKey)}`}
      imageUrl={item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl}
      title={item.title}
      overlayMeta={item.releaseYear ?? item.artist ?? null}
      badge={item.secondaryTypes[0] ?? item.primaryType ?? null}
      score={item.scoreLabel ?? item.releaseYear ?? 'NR'}
      statusControl={
        <MusicAlbumLibraryIconButton saved={library.saved} pending={library.pending} onToggle={library.toggle} />
      }
    />
  )
}

function MusicTrackCard({ item }: { item: MusicTrackSearchItem }) {
  const { t } = useTranslation()
  const favorites = useFavoriteSongs()
  const favoriteInput: MusicFavoriteTrackInput = {
    provider: 'musicbrainz',
    externalId: item.recordingMbid ?? item.mediaKey,
    mediaKey: item.mediaKey,
    title: item.title,
    artists: item.artists.map((artist) => artist.name),
    release: item.releaseMbid
      ? {
          id: `musicbrainz:${item.releaseMbid}`,
          provider: 'musicbrainz',
          externalId: item.releaseMbid,
          title: item.albumTitle ?? item.title,
          artists: item.artists.map((artist) => artist.name),
          releaseDate: null,
          releaseType: 'unknown',
          providerReleaseType: null,
          coverUrl: item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl,
          discNumber: null,
          trackNumber: null,
        }
      : null,
    coverUrl: item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl,
    durationMs: item.durationMs,
    isrcs: item.isrcs,
  }
  return (
    <ResourceCard
      kind="music"
      mediaKey={item.mediaKey}
      to={`/music/${encodeURIComponent(item.releaseMediaKey)}`}
      imageUrl={item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl}
      title={item.title}
      overlayMeta={item.artist}
      badge={t('track')}
      score={item.scoreLabel ?? 'NR'}
      statusControl={
        <FavoriteSongIconButton
          selected={favorites.has(item.mediaKey)}
          pending={favorites.pendingMediaKey === item.mediaKey}
          onToggle={() => favorites.toggle(favoriteInput)}
        />
      }
    />
  )
}

function BookCard({ item }: { item: BookSearchItem }) {
  return (
    <ResourceCard
      kind="book"
      mediaKey={item.mediaKey}
      to={`/books/${encodeURIComponent(item.mediaKey)}`}
      imageUrl={item.coverUrl}
      title={item.title}
      overlayMeta={item.authors[0] ?? (item.firstPublishYear ? String(item.firstPublishYear) : null)}
      badge={null}
      score={item.firstPublishYear ? String(item.firstPublishYear) : 'NR'}
    />
  )
}

export function LibraryResourceCard({ kind, mediaKey }: { kind: ResourceKind; mediaKey: string }) {
  const music = useMusicAlbumDetails(mediaKey, { enabled: kind === 'music' })
  const book = useBookDetails(mediaKey, { enabled: kind === 'book' })
  const loading = kind === 'music' ? music.isLoading : book.isLoading

  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-[2/3] rounded-xl" />
        <Skeleton className="mx-1 h-4 w-2/3" />
        <Skeleton className="mx-1 h-3 w-1/2" />
      </div>
    )
  }

  if (kind === 'music' && music.data) return <MusicAlbumCard item={music.data} />
  if (kind === 'book' && book.data) return <BookCard item={book.data} />

  return (
    <Card className="flex aspect-[2/3] items-center justify-center break-all p-4 text-center text-muted-foreground text-sm">
      {mediaKey}
    </Card>
  )
}

function ResourceCard({
  kind,
  mediaKey,
  to,
  imageUrl,
  title,
  overlayMeta,
  badge,
  score,
  statusControl,
}: {
  kind: ResourceKind
  mediaKey: string
  to: string
  imageUrl: string | null | undefined
  title: string
  overlayMeta: string | null
  badge: string | null
  score: string
  statusControl?: ReactNode
}) {
  const { t } = useTranslation()
  const { getResourceStatus, setResourceStatus } = useLibrary()
  const status = getResourceStatus({ kind, mediaKey })

  async function handleStatusChange(nextStatus: MediaStatus) {
    try {
      await setResourceStatus({ kind, mediaKey }, nextStatus)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('mediaStatusToggleFailed'))
    }
  }

  return (
    <Card className="group gap-0 overflow-visible bg-transparent p-0 ring-0">
      <CardContent
        data-theme="dark"
        className="relative aspect-[2/3] overflow-hidden rounded-xl bg-card p-0 shadow-[0_18px_38px_color-mix(in_srgb,var(--shade)_18%,transparent)] ring-1 ring-foreground/10 transition duration-300 group-hover:-translate-y-1 group-hover:shadow-[0_28px_58px_color-mix(in_srgb,var(--shade)_28%,transparent)]"
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={`${title} cover`}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            {kind === 'book' ? <BookOpen className="size-8" /> : <Disc3 className="size-8" />}
          </div>
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-shade via-shade/18 to-transparent opacity-92" />
        <Link to={to} aria-label={title} className="absolute inset-0 z-10" />
        {statusControl ?? <ResourceCardStatusMenu kind={kind} status={status} onChange={handleStatusChange} />}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-4 text-ink">
          <div className="mb-2 flex items-center gap-2 text-ink/72 text-xs">
            {badge ? (
              <Badge variant="secondary" className="bg-ink/14 text-ink backdrop-blur">
                {badge}
              </Badge>
            ) : null}
            <span className="truncate">{overlayMeta ?? t('unknown')}</span>
          </div>
          <h2 className="line-clamp-2 text-balance font-semibold text-base leading-tight drop-shadow sm:text-xl">
            {title}
          </h2>
        </div>
      </CardContent>
      <CardContent className="px-1 pt-3">
        <div className="flex min-w-0 items-center justify-between gap-2 text-muted-foreground text-sm">
          <Tooltip>
            <TooltipTrigger className="min-w-0">
              <span className="block max-w-full truncate text-left">{title}</span>
            </TooltipTrigger>
            <TooltipContent>{title}</TooltipContent>
          </Tooltip>
          <span className="shrink-0 font-medium text-foreground text-xs">{score}</span>
        </div>
      </CardContent>
    </Card>
  )
}

function useMusicAlbumLibrary(album: Pick<MusicAlbumSearchItem, 'mediaKey'> | null) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const collections = useQuery({
    queryKey: queryKeys.music.library('album'),
    queryFn: async () => (await listMusicCollections('album')).items,
    enabled: Boolean(album),
  })
  const collection = collections.data?.find((item) => item.externalId === album?.mediaKey) ?? null
  const mutation = useMutation({
    mutationFn: async () => {
      if (!album) throw new Error('Music album is unavailable.')
      return collection ? removeMusicCollection(collection.id) : saveMusicAlbum(album.mediaKey)
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.music.library('album') })
      toast.success(collection ? t('collectionRemoved') : t('albumSaved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('albumSaveFailed')),
  })
  return { saved: Boolean(collection), pending: mutation.isPending, toggle: () => mutation.mutate() }
}

function useFavoriteSongs() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const favorites = useQuery({
    queryKey: queryKeys.music.favorites,
    queryFn: async () => await getFavoriteSongs(),
  })
  const mutation = useMutation({
    mutationFn: ({ track, selected }: { track: MusicFavoriteTrackInput; selected: boolean }) =>
      setFavoriteSong(track, selected),
    onSuccess: async (_payload, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['music', 'library'] })
      toast.success(variables.selected ? t('favoriteSongAdded') : t('favoriteSongRemoved'))
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : t('favoriteSongFailed')),
  })
  const has = (mediaKey: string) => favorites.data?.tracks.some((track) => track.mediaKey === mediaKey) ?? false
  return {
    has,
    pendingMediaKey: mutation.isPending ? mutation.variables?.track.mediaKey : null,
    toggle: (track: MusicFavoriteTrackInput) => mutation.mutate({ track, selected: !has(track.mediaKey) }),
  }
}

function toFavoriteTrackInput(
  album: MusicAlbumDetails,
  mediumPosition: number,
  trackPosition: number,
): MusicFavoriteTrackInput {
  const track = album.media
    .find((medium) => medium.position === mediumPosition)
    ?.tracks.find((item) => item.position === trackPosition)
  if (!track) throw new Error('Music track is unavailable.')
  const externalId = track.recordingMbid ?? `${album.releaseGroupMbid}:${mediumPosition}:${trackPosition}`
  return {
    provider: 'musicbrainz',
    externalId,
    mediaKey: track.recordingMediaKey ?? `musicbrainz:recording:${externalId}`,
    title: track.title,
    artists: album.artist ? [album.artist] : [],
    release: {
      id: `musicbrainz:${album.releaseGroupMbid}`,
      provider: 'musicbrainz',
      externalId: album.releaseGroupMbid,
      title: album.title,
      artists: album.artist ? [album.artist] : [],
      releaseDate: album.releaseDate ?? album.firstReleaseDate,
      releaseType: normalizeReleaseType(album.primaryType),
      providerReleaseType: album.primaryType,
      coverUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
      discNumber: mediumPosition,
      trackNumber: trackPosition,
    },
    coverUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
    durationMs: track.lengthMs,
    isrcs: track.isrcs,
  }
}

function normalizeReleaseType(value: string | null): MusicReleaseKind {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'album') return 'album'
  if (normalized === 'single') return 'single'
  if (normalized === 'ep') return 'ep'
  if (normalized === 'broadcast') return 'broadcast'
  return normalized ? 'other' : 'unknown'
}

function FavoriteSongButton({
  selected,
  pending,
  onToggle,
}: {
  selected: boolean
  pending: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      disabled={pending}
      onClick={onToggle}
      title={selected ? t('removeFavoriteSong') : t('addFavoriteSong')}
      aria-label={selected ? t('removeFavoriteSong') : t('addFavoriteSong')}
    >
      {pending ? (
        <LoaderCircle className="animate-spin" />
      ) : (
        <Heart className={cn(selected && 'fill-brand text-brand')} />
      )}
    </Button>
  )
}

function FavoriteSongIconButton({
  selected,
  pending,
  onToggle,
}: {
  selected: boolean
  pending: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      disabled={pending}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      aria-label={selected ? t('removeFavoriteSong') : t('addFavoriteSong')}
      title={selected ? t('removeFavoriteSong') : t('addFavoriteSong')}
      className="absolute top-2 right-2 z-30 flex size-10 items-center justify-center text-ink drop-shadow-[0_2px_6px_color-mix(in_srgb,var(--shade)_55%,transparent)] transition hover:scale-110 disabled:opacity-60"
    >
      {pending ? (
        <LoaderCircle className="size-5 animate-spin" />
      ) : (
        <Heart className={cn('size-6', selected && 'fill-brand text-brand')} />
      )}
    </button>
  )
}

function MusicAlbumLibraryButton({
  saved,
  pending,
  onToggle,
}: {
  saved: boolean
  pending: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant="secondary"
      size="icon-lg"
      className="size-11 shrink-0 rounded-xl border-ink/18 bg-ink/12 text-ink shadow-lg backdrop-blur hover:bg-ink/20 hover:text-ink"
      onClick={onToggle}
      disabled={pending}
      aria-label={saved ? t('removeFromLibrary') : t('saveToLibrary')}
      title={saved ? t('removeFromLibrary') : t('saveToLibrary')}
    >
      {pending ? <LoaderCircle className="animate-spin" /> : <Heart className={cn(saved && 'fill-brand text-brand')} />}
    </Button>
  )
}

function MusicAlbumLibraryIconButton({
  saved,
  pending,
  onToggle,
}: {
  saved: boolean
  pending: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      disabled={pending}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      aria-label={saved ? t('removeFromLibrary') : t('saveToLibrary')}
      title={saved ? t('removeFromLibrary') : t('saveToLibrary')}
      className="absolute top-2 right-2 z-30 flex size-10 items-center justify-center text-ink drop-shadow-[0_2px_6px_color-mix(in_srgb,var(--shade)_55%,transparent)] transition hover:scale-110 disabled:opacity-60"
    >
      {pending ? (
        <LoaderCircle className="size-5 animate-spin" />
      ) : (
        <Heart className={cn('size-6', saved && 'fill-brand text-brand')} />
      )}
    </button>
  )
}

function ResourceCardStatusMenu({
  kind,
  status,
  onChange,
}: {
  kind: ResourceKind
  status: MediaStatus
  onChange: (nextStatus: MediaStatus) => Promise<void>
}) {
  const { t } = useTranslation()

  function handleTriggerClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation()
  }

  return (
    <div className="absolute top-2 right-2 z-30">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              onPointerDown={handleTriggerClick}
              onClick={handleTriggerClick}
              aria-label={t('mediaStatus')}
              title={t('mediaStatus')}
              className={cn(
                'flex size-10 items-center justify-center text-ink/88 drop-shadow-[0_2px_6px_color-mix(in_srgb,var(--shade)_55%,transparent)] transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink md:group-hover:opacity-100',
                status === 'none' && 'opacity-100 hover:text-brand md:opacity-0',
                status === 'saved' && 'text-brand opacity-100',
                status === 'watched' && 'text-ready opacity-100',
              )}
            >
              {status === 'watched' ? (
                <CircleCheck className="size-6 fill-ready text-ground" />
              ) : (
                <Heart className={cn('size-6', status === 'saved' && 'fill-brand text-brand')} />
              )}
            </button>
          }
        />
        <DropdownMenuContent align="end" className="w-44" onClick={(event) => event.stopPropagation()}>
          <DropdownMenuItem
            onClick={(event) => {
              event.stopPropagation()
              void onChange('saved')
            }}
          >
            <Heart className={cn(status === 'saved' && 'fill-brand text-brand')} />
            {t('saveToLibrary')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={(event) => {
              event.stopPropagation()
              void onChange('watched')
            }}
          >
            <CircleCheck className={cn(status === 'watched' && 'fill-ready text-ground')} />
            {kind === 'music' ? t('markListened') : t('markRead')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={(event) => {
              event.stopPropagation()
              void onChange('none')
            }}
            disabled={status === 'none'}
          >
            <RotateCcw />
            {t('clearMediaStatus')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function ResourceFact({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-ink/10 p-4 text-ink backdrop-blur ring-1 ring-ink/10">
      <div className="flex items-center gap-2 text-ink/58 text-xs">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-2 truncate font-medium text-sm">{value}</div>
    </div>
  )
}

function ResourceSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 font-semibold text-xl">{title}</h2>
      {children}
    </section>
  )
}

function EmptyResourceSection() {
  const { t } = useTranslation()
  return (
    <Card className="flex min-h-40 items-center justify-center p-6 text-muted-foreground">
      {t('noResourceDetails')}
    </Card>
  )
}

function ResourceGridSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-6 sm:gap-x-4 sm:gap-y-7 md:grid-cols-3 xl:grid-cols-5 2xl:grid-cols-6">
      {resourceSkeletonKeys.map((key) => (
        <div key={key} className="flex flex-col gap-3">
          <Skeleton className="aspect-[2/3] rounded-xl" />
          <Skeleton className="mx-1 h-4 w-2/3" />
          <Skeleton className="mx-1 h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}

function ResourceDetailSkeleton() {
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1520px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
      <div className="grid gap-5 rounded-2xl border bg-card p-4 sm:p-5 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-7 lg:p-6">
        <Skeleton className="aspect-[2/3] rounded-xl" />
        <div className="space-y-4">
          <Skeleton className="h-8 w-32" />
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
    </div>
  )
}

function ResourceDetailError({ message }: { message: string }) {
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1520px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
      <Card className="flex min-h-80 items-center justify-center p-8 text-muted-foreground">{message}</Card>
    </div>
  )
}

function getTrackCount(album: MusicAlbumDetails) {
  return album.media.reduce((total, medium) => total + medium.trackCount, 0)
}

function formatTrackLength(lengthMs: number | null) {
  if (!lengthMs) return ''
  const totalSeconds = Math.round(lengthMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

function isString(value: string | null | undefined): value is string {
  return Boolean(value)
}
