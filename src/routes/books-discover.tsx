import { sameMusicName } from '@shared/music-names'
import type { LibraryBook } from '@shared/types/library'
import type { BookSearchItem } from '@shared/types/metadata'
import type { BookTrendingPeriod } from '@shared/types/views'
import { BOOK_DISCOVER_SUBJECTS } from '@shared/types/views'
import { useQuery } from '@tanstack/react-query'
import {
  Briefcase,
  Feather,
  Heart,
  Landmark,
  type LucideIcon,
  Rocket,
  ScanSearch,
  UserRound,
  WandSparkles,
} from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { bookPath, isFinished, lastFormat, leadAuthor, progressPercent } from '@/components/books/book-format'
import { BookPoster, BooksHeader, booksTabPaths } from '@/components/books/books-chrome'
import {
  ClearFilters,
  EmptyList,
  FilterBar,
  FilterMenu,
  PosterGrid,
  PosterGridSkeleton,
} from '@/components/title/films-chrome'
import { Rail } from '@/components/title/poster'
import { ColorTile } from '@/components/ui/color-tile'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryBooks } from '@/hooks/use-book-queries'
import { useBookSearch, useDoubanBookChart } from '@/hooks/use-resource-queries'
import { type DoubanBookChart, getBookDiscover } from '@/lib/api'
import { queryKeys } from '@/lib/query-keys'
import { libraryLine } from '@/routes/books'

const CHARTS = ['trending', 'douban-top250', 'douban-new'] as const
type BookChart = (typeof CHARTS)[number]
const PERIODS = ['daily', 'weekly', 'monthly', 'yearly'] as const
/** The Open Library subjects AirMeta keeps warm, each a tile in its own hue. */
const SUBJECTS: Record<string, { tile: string; Icon: LucideIcon }> = {
  fiction: { tile: 'bg-genre-alternative', Icon: Feather },
  science_fiction: { tile: 'bg-genre-electro', Icon: Rocket },
  fantasy: { tile: 'bg-genre-rnb', Icon: WandSparkles },
  mystery_and_detective_stories: { tile: 'bg-genre-blues', Icon: ScanSearch },
  romance: { tile: 'bg-genre-pop', Icon: Heart },
  history: { tile: 'bg-genre-country', Icon: Landmark },
  biography: { tile: 'bg-genre-soul', Icon: UserRound },
  business: { tile: 'bg-genre-jazz', Icon: Briefcase },
}
const SUBJECT_KEYS = Object.keys(SUBJECTS)
/** The subjects shown as rails under the charts. */
const RAIL_SUBJECTS = BOOK_DISCOVER_SUBJECTS
/** The languages Open Library's trending books can be narrowed to, by their MARC codes. */
const LANGUAGES: Record<string, string> = { chi: 'zh', eng: 'en', jpn: 'ja', fre: 'fr', ger: 'de', spa: 'es' }
/** The page size AirMeta keeps Open Library's lists warm at. */
const PAGE_SIZE = 24
const CARD_WIDTH = 'w-[148px] flex-none snap-start sm:w-[168px]'

/** Where a list of books comes from: Open Library's trending books or a subject, or a Douban list. */
type BookList =
  | { kind: 'trending'; period: BookTrendingPeriod }
  | { kind: 'subject'; subject: string }
  | { kind: 'douban'; chart: DoubanBookChart }

/** Whether the browser's first language is Chinese, whose readers see Douban's lists first. */
export function readsChinese(languages: readonly string[]): boolean {
  const first = languages[0]
  if (!first) return false
  try {
    return new Intl.Locale(first).language === 'zh'
  } catch {
    return false
  }
}

/**
 * Books → Discover, laid out like Films & Series and Music: Open Library's trending books, Douban's
 * new books and Top 250 (first for a reader in Chinese), what the member is reading and each
 * subject as rails; choosing a chart, a subject or a language turns them into one grid. Every
 * filter lives in the URL. An entry opens its clean address straight away; a book the drive holds
 * says so.
 */
export function BooksDiscoverPage() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const subject = pick(params.get('subject'), ['', ...SUBJECT_KEYS], '')
  const chart: BookChart | '' = subject ? '' : pick(params.get('chart'), ['', ...CHARTS], '')
  const period = pick(params.get('period'), PERIODS, 'weekly')
  // Only Open Library's trending books name their languages; Douban's lists are all in Chinese.
  const trending = !subject && (chart === '' || chart === 'trending')
  const language = trending ? pick(params.get('lang'), ['', ...Object.keys(LANGUAGES)], '') : ''
  const grid = Boolean(subject || chart || language)
  const languageName = new Intl.DisplayNames([i18n.language], { type: 'language' })

  function update(key: 'chart' | 'subject' | 'period' | 'lang', value: string, fallback = '') {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== fallback) next.set(key, value)
        else next.delete(key)
        // A chart and a subject do not combine; a language narrows only the trending books.
        if (key === 'chart' && value) next.delete('subject')
        if (key === 'subject' && value) next.delete('chart')
        if ((key === 'chart' && value && value !== 'trending') || (key === 'subject' && value)) {
          next.delete('lang')
          next.delete('period')
        }
        return next
      },
      { replace: true },
    )
  }

  if (query) return <BookSearchResults query={query} />
  const list: BookList = subject
    ? { kind: 'subject', subject }
    : chart === 'douban-top250' || chart === 'douban-new'
      ? { kind: 'douban', chart: chart === 'douban-top250' ? 'top250' : 'new' }
      : { kind: 'trending', period }
  return (
    <>
      <BooksHeader tab="discover" />
      <FilterBar
        count={
          grid
            ? t('musicFromSource', { source: list.kind === 'douban' ? t('bookSourceDouban') : 'Open Library' })
            : null
        }
      >
        <FilterMenu
          label={t('bookChartFilter')}
          anyLabel={t('all')}
          value={chart}
          options={CHARTS.map((value) => ({ value, label: t(`bookChart.${value}`) }))}
          onChange={(value) => update('chart', value)}
        />
        <FilterMenu
          label={t('bookSubjectFilter')}
          anyLabel={t('all')}
          value={subject}
          options={SUBJECT_KEYS.map((value) => ({ value, label: t(`bookSubjects.${value}`) }))}
          onChange={(value) => update('subject', value)}
        />
        {trending ? (
          <FilterMenu
            label={t('bookLanguageFilter')}
            anyLabel={t('all')}
            value={language}
            options={Object.entries(LANGUAGES).map(([value, code]) => ({
              value,
              label: languageName.of(code) ?? code,
            }))}
            onChange={(value) => update('lang', value)}
          />
        ) : null}
        {trending && grid ? (
          <FilterMenu
            label={t('musicPeriod')}
            value={period}
            options={PERIODS.map((value) => ({ value, label: t(`bookPeriod.${value}`) }))}
            onChange={(value) => update('period', value, 'weekly')}
          />
        ) : null}
        {grid ? <ClearFilters to={booksTabPaths.discover} label={t('filmsClearFilters')} /> : null}
      </FilterBar>
      {grid ? <BookListGrid list={list} language={language} /> : <DiscoverRails />}
    </>
  )
}

interface Shelf {
  key: string
  title: string
  /** Where "All" goes: the same list as a grid. */
  more: string
}

function shelvesFor(chinese: boolean, t: (key: string) => string): { charts: Shelf[]; subjects: Shelf[] } {
  const more = (query: Record<string, string>) => `${booksTabPaths.discover}?${new URLSearchParams(query)}`
  const trending: Shelf = {
    key: 'trending',
    title: t('bookChart.trending'),
    more: more({ chart: 'trending' }),
  }
  const douban: Shelf[] = [
    {
      key: 'douban-new',
      title: t('bookChart.douban-new'),
      more: more({ chart: 'douban-new' }),
    },
    {
      key: 'douban-top250',
      title: t('bookChart.douban-top250'),
      more: more({ chart: 'douban-top250' }),
    },
  ]
  const subjects = RAIL_SUBJECTS.map(
    (subject): Shelf => ({
      key: `subject-${subject}`,
      title: t(`bookSubjects.${subject}`),
      more: more({ subject }),
    }),
  )
  return { charts: chinese ? [...douban, trending] : [trending, ...douban], subjects }
}

function DiscoverRails() {
  const { t } = useTranslation()
  const chinese = readsChinese(navigator.languages ?? [navigator.language])
  const { charts, subjects } = shelvesFor(chinese, t)
  const discover = useQuery({ queryKey: queryKeys.books.drive.discover, queryFn: getBookDiscover })
  const library = discover.data?.library ?? []
  const held = heldBooks(library)
  const shelfRail = (shelf: Shelf) => (
    <ShelfRail
      key={shelf.key}
      shelf={shelf}
      held={held}
      items={discover.data?.shelves[shelf.key] ?? []}
      pending={discover.isPending}
    />
  )
  if (discover.error) return <EmptyList>{t('bookDiscoverFailed')}</EmptyList>
  return (
    <div className="pb-14">
      {shelfRail(charts[0])}
      <ReadingNowRail books={library} />
      {charts.slice(1).map(shelfRail)}
      <SubjectTiles />
      {subjects.map(shelfRail)}
    </div>
  )
}

/** Every subject as a tile that opens its books. */
function SubjectTiles() {
  const { t } = useTranslation()
  return (
    <Rail title={t('bookBrowseSubjects')}>
      {SUBJECT_KEYS.map((subject) => (
        <ColorTile
          key={subject}
          tile={SUBJECTS[subject].tile}
          Icon={SUBJECTS[subject].Icon}
          name={t(`bookSubjects.${subject}`)}
          to={`${booksTabPaths.discover}?${new URLSearchParams({ subject })}`}
        />
      ))}
    </Rail>
  )
}

/** The books the member has started and not finished, the latest read first. */
function ReadingNowRail({ books }: { books: LibraryBook[] }) {
  const { t } = useTranslation()
  const reading = books
    .filter((book) => {
      const format = lastFormat(book)
      return progressPercent(book, format) !== null && !isFinished(book, format)
    })
    .sort((a, b) => lastRead(b).localeCompare(lastRead(a)))
  if (reading.length === 0) return null
  return (
    <Rail
      title={t('bookReadingNow')}
      action={
        <Link
          to={`${booksTabPaths.library}?state=reading&sort=recent`}
          className="font-semibold text-[14px] text-ink-2 hover:text-ink"
        >
          {t('filmsAll')}
        </Link>
      }
    >
      {reading.map((book) => (
        <div key={book.mediaKey} className={CARD_WIDTH}>
          <BookPoster
            to={bookPath(book.mediaKey, lastFormat(book))}
            mediaKey={book.mediaKey}
            title={book.title}
            author={book.authors[0] ?? null}
            coverUrl={book.coverUrl}
            sub={libraryLine(book, null, t)}
          />
        </div>
      ))}
    </Rail>
  )
}

const lastRead = (book: LibraryBook) =>
  book.progress.reduce((max, item) => (item.updatedAt > max ? item.updatedAt : max), '')

/** One page after another of a list of books, from Open Library or Douban. */
function useBookList(list: BookList) {
  const openLibrary = useBookSearch(
    '',
    {
      mode: list.kind === 'subject' ? 'subject' : 'trending',
      period: list.kind === 'trending' ? list.period : 'weekly',
      subject: list.kind === 'subject' ? list.subject : undefined,
      pageSize: PAGE_SIZE,
    },
    { enabled: list.kind !== 'douban' },
  )
  const douban = useDoubanBookChart(list.kind === 'douban' ? list.chart : 'top250', PAGE_SIZE, {
    enabled: list.kind === 'douban',
  })
  return list.kind === 'douban' ? douban : openLibrary
}

function ShelfRail({
  shelf,
  held,
  items,
  pending,
}: {
  shelf: Shelf
  held: HeldBooks
  items: BookSearchItem[]
  pending: boolean
}) {
  const { t } = useTranslation()
  if (!pending && items.length === 0) return null
  return (
    <Rail
      title={shelf.title}
      action={
        <Link to={shelf.more} className="font-semibold text-[14px] text-ink-2 hover:text-ink">
          {t('filmsAll')}
        </Link>
      }
    >
      {pending
        ? Array.from({ length: 8 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
            <div key={index} className={CARD_WIDTH}>
              <Skeleton className="aspect-[2/3] w-full rounded-[10px] bg-glass" />
              <Skeleton className="mt-2.5 h-4 w-3/4 bg-glass" />
            </div>
          ))
        : items.map((item) => (
            <div key={item.mediaKey} className={CARD_WIDTH}>
              <DiscoverPoster item={item} held={held} />
            </div>
          ))}
    </Rail>
  )
}

function BookListGrid({ list, language }: { list: BookList; language: string }) {
  const { t } = useTranslation()
  const held = useHeldBooks()
  const query = useBookList(list)
  const items = (query.data?.pages.flatMap((page) => page.results) ?? []).filter(
    (item) => !language || item.languages.includes(language),
  )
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

  if (query.isPending) return <PosterGridSkeleton />
  if (query.error) return <EmptyList>{t('bookDiscoverFailed')}</EmptyList>
  return (
    <>
      {items.length === 0 && !hasNextPage ? <EmptyList>{t('bookDiscoverEmpty')}</EmptyList> : null}
      {items.length > 0 ? (
        <PosterGrid label={t('filmsTabDiscover')}>
          {items.map((item) => (
            <DiscoverPoster key={item.mediaKey} item={item} held={held} />
          ))}
        </PosterGrid>
      ) : null}
      <div ref={sentinel} className="flex min-h-10 items-center justify-center pb-10 text-[13px] text-ink-3">
        {isFetchingNextPage ? t('loadingMore') : null}
      </div>
    </>
  )
}

/** A search for books, from the search box. */
function BookSearchResults({ query }: { query: string }) {
  const { t } = useTranslation()
  const held = useHeldBooks()
  const search = useBookSearch(query, { mode: 'trending', period: 'weekly', pageSize: PAGE_SIZE })
  const items = search.data?.pages.flatMap((page) => page.results) ?? []
  const sentinel = useRef<HTMLDivElement | null>(null)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = search

  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasNextPage) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) void fetchNextPage()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  return (
    <>
      <BooksHeader tab="discover" />
      <FilterBar>
        <span className="font-semibold text-[15px] text-ink">{t('musicSearchResults', { query })}</span>
      </FilterBar>
      {search.isPending ? <PosterGridSkeleton /> : null}
      {search.error ? <EmptyList>{t('bookDiscoverFailed')}</EmptyList> : null}
      {search.data && items.length === 0 ? <EmptyList>{t('bookDiscoverEmpty')}</EmptyList> : null}
      {items.length > 0 ? (
        <PosterGrid label={t('filmsTabDiscover')}>
          {items.map((item) => (
            <DiscoverPoster key={item.mediaKey} item={item} held={held} />
          ))}
        </PosterGrid>
      ) : null}
      <div ref={sentinel} aria-hidden="true" className="h-px" />
    </>
  )
}

interface HeldBooks {
  find: (item: BookSearchItem) => LibraryBook | undefined
}

/**
 * The drive's books, to say which listed books it holds: by the book's key, or for a Douban entry,
 * which goes by its Douban id until it is opened, by its title and author.
 */
function useHeldBooks(): HeldBooks {
  const library = useLibraryBooks()
  return heldBooks(library.data ?? [])
}

function heldBooks(books: LibraryBook[]): HeldBooks {
  const byKey = new Map(books.map((book) => [book.mediaKey, book]))
  return {
    find: (item) =>
      byKey.get(item.mediaKey) ??
      (item.mediaKey.startsWith('doubanbook:')
        ? books.find(
            (book) =>
              sameMusicName(book.title, item.title) &&
              (!item.authors[0] || book.authors.some((name) => sameMusicName(name, item.authors[0]))),
          )
        : undefined),
  }
}

/** A listed book: it opens its clean address at once; one the drive holds shows where the member is. */
function DiscoverPoster({ item, held }: { item: BookSearchItem; held: HeldBooks }) {
  const { t } = useTranslation()
  const own = held.find(item)
  return (
    <BookPoster
      to={own ? bookPath(own.mediaKey, lastFormat(own)) : bookPath(item.mediaKey)}
      mediaKey={own?.mediaKey ?? item.mediaKey}
      title={item.title}
      {...leadAuthor(item)}
      coverUrl={item.coverUrl}
      sub={own ? libraryLine(own, null, t) : item.firstPublishYear ? String(item.firstPublishYear) : null}
    />
  )
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
