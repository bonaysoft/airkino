import type {
  BookDiscoveryInput,
  BookDiscoveryMode,
  BookSearchItem,
  BookTrendingPeriod,
  LibraryKind,
  LibraryResourceInput,
} from '@shared/types'
import { BookOpen, CalendarDays, CircleCheck, Disc3, Heart, Languages, RotateCcw, Search } from 'lucide-react'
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
import { useBookDetails, useBookSearch } from '@/hooks/use-resource-queries'
import { getBookReleaseSearchContext } from '@/lib/release-search-context'
import {
  compareResourceTitle,
  getResourceSearchSort,
  getResourceSearchSortOptions,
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
const bookSubjectOptions = ['fiction', 'fantasy', 'romance', 'science_fiction', 'business', 'history', 'biography']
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
  const book = useBookDetails(mediaKey, { enabled: kind === 'book' })

  if (book.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-[2/3] rounded-xl" />
        <Skeleton className="mx-1 h-4 w-2/3" />
        <Skeleton className="mx-1 h-3 w-1/2" />
      </div>
    )
  }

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

function isString(value: string | null | undefined): value is string {
  return Boolean(value)
}
