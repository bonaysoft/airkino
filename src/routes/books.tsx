import type { BookFormat, BookTrendingPeriod, LibraryBook } from '@shared/types'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { bookPath, isFinished, lastFormat, progressPercent } from '@/components/books/book-format'
import { BookPoster, BooksHeader, booksTabPaths } from '@/components/books/books-chrome'
import {
  EmptyList,
  FilterBar,
  FilterMenu,
  PosterGrid,
  PosterGridSkeleton,
  Segments,
} from '@/components/title/films-chrome'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibrary } from '@/contexts/library'
import { useLibraryBooks } from '@/hooks/use-book-queries'
import { useBookDetails, useBookSearch } from '@/hooks/use-resource-queries'

const FORMAT_FILTERS = ['all', 'ebook', 'audiobook'] as const
const STATE_FILTERS = ['reading', 'finished', 'unread'] as const
const SORTS = ['added', 'recent', 'title', 'author'] as const
type BookSort = (typeof SORTS)[number]
type StateFilter = (typeof STATE_FILTERS)[number]

/**
 * Books → Library (books.html): what the drive holds. A book held as an ebook and an audiobook
 * is one book; its line names both and where the member is in the one they used last.
 */
export function BooksLibraryPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const format = pick(params.get('format'), FORMAT_FILTERS, 'all')
  const state = pick(params.get('state'), [...STATE_FILTERS, ''] as const, '')
  const subject = params.get('subject') ?? ''
  const sort = pick(params.get('sort'), SORTS, 'added')
  const books = useLibraryBooks()
  const all = books.data ?? []

  const subjects = useMemo(
    () => [...new Set(all.flatMap((book) => book.subjects))].sort((a, b) => a.localeCompare(b)),
    [all],
  )
  const items = sortBooks(
    all.filter(
      (book) =>
        (format === 'all' || book.formats.includes(format)) &&
        (!subject || book.subjects.includes(subject)) &&
        (!state || readingState(book, format) === state),
    ),
    sort,
  )
  const count = (value: (typeof FORMAT_FILTERS)[number]) =>
    value === 'all' ? all.length : all.filter((book) => book.formats.includes(value)).length

  function update(key: string, value: string, fallback: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== fallback) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  const empty = books.data && books.data.length === 0
  return (
    <>
      <BooksHeader tab="library" />
      <FilterBar count={books.data ? t('bookCount', { count: items.length }) : null}>
        <Segments
          label={t('bookFormat')}
          value={format}
          options={FORMAT_FILTERS.map((value) => ({
            value,
            label: value === 'all' ? t('all') : t(value),
            count: books.data ? count(value) : undefined,
          }))}
          onChange={(value) => update('format', value, 'all')}
        />
        <FilterMenu
          label={t('bookStateFilter')}
          anyLabel={t('all')}
          value={state}
          options={STATE_FILTERS.map((value) => ({ value, label: t(`bookState.${value}`) }))}
          onChange={(value) => update('state', value, '')}
        />
        {subjects.length > 0 ? (
          <FilterMenu
            label={t('bookSubjectFilter')}
            anyLabel={t('all')}
            value={subjects.includes(subject) ? subject : ''}
            options={subjects.map((value) => ({ value, label: value }))}
            onChange={(value) => update('subject', value, '')}
            className="max-sm:hidden"
          />
        ) : null}
        <FilterMenu
          label={t('sort')}
          value={sort}
          options={SORTS.map((value) => ({ value, label: t(`bookSort.${value}`) }))}
          onChange={(value) => update('sort', value, 'added')}
        />
      </FilterBar>
      {books.isPending ? <PosterGridSkeleton /> : null}
      {books.error ? <EmptyList>{t('bookLibraryFailed')}</EmptyList> : null}
      {empty ? (
        <EmptyList
          action={
            <Link to={booksTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('bookLibraryEmptyAction')}
            </Link>
          }
        >
          {t('bookLibraryEmpty')}
        </EmptyList>
      ) : null}
      {!empty && books.data && items.length === 0 ? <EmptyList>{t('bookFilteredEmpty')}</EmptyList> : null}
      {items.length > 0 ? (
        <PosterGrid label={t('filmsTabLibrary')}>
          {items.map((book) => (
            <BookPoster
              key={book.mediaKey}
              to={bookPath(book.mediaKey, format === 'all' ? lastFormat(book) : format)}
              mediaKey={book.mediaKey}
              title={book.title}
              author={book.authors[0] ?? null}
              coverUrl={book.coverUrl}
              sub={libraryLine(book, format === 'all' ? null : format, t)}
            />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

/** `Ebook · Audiobook · Read 42%`: the formats held, then where the member is. */
export function libraryLine(
  book: LibraryBook,
  only: BookFormat | null,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  const formats = book.formats.map((format) => t(format)).join(' · ')
  const format = only ?? lastFormat(book)
  const percent = progressPercent(book, format)
  if (percent === null) return formats
  if (isFinished(book, format)) return `${formats} · ${t('bookFinished')}`
  return `${formats} · ${t(format === 'audiobook' ? 'bookListenedPercent' : 'bookReadPercent', { percent })}`
}

function readingState(book: LibraryBook, format: (typeof FORMAT_FILTERS)[number]): StateFilter {
  const formats = format === 'all' ? book.formats : [format]
  if (formats.some((item) => isFinished(book, item))) return 'finished'
  if (formats.some((item) => progressPercent(book, item) !== null)) return 'reading'
  return 'unread'
}

function sortBooks(books: LibraryBook[], sort: BookSort): LibraryBook[] {
  const copy = [...books]
  if (sort === 'title') return copy.sort((a, b) => a.title.localeCompare(b.title))
  if (sort === 'author') return copy.sort((a, b) => (a.authors[0] ?? '').localeCompare(b.authors[0] ?? ''))
  if (sort === 'recent') {
    const last = (book: LibraryBook) =>
      book.progress.reduce((max, item) => (item.updatedAt > max ? item.updatedAt : max), '')
    return copy.sort((a, b) => last(b).localeCompare(last(a)) || b.addedAt.localeCompare(a.addedAt))
  }
  return copy.sort((a, b) => b.addedAt.localeCompare(a.addedAt))
}

const DISCOVER_PERIODS = ['daily', 'weekly', 'monthly', 'yearly'] as const
const DISCOVER_SUBJECTS = [
  'fiction',
  'science_fiction',
  'fantasy',
  'mystery_and_detective_stories',
  'romance',
  'history',
  'biography',
  'business',
] as const

/** Books → Discover: what is popular on Open Library, or by subject; a book the drive holds says so. */
export function BooksDiscoverPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const subject = pick(params.get('subject'), [...DISCOVER_SUBJECTS, ''] as const, '')
  const period = pick(params.get('period'), DISCOVER_PERIODS, 'weekly') as BookTrendingPeriod
  const discovery = useMemo(
    () => ({
      mode: subject ? ('subject' as const) : ('trending' as const),
      period,
      subject: subject || undefined,
      pageSize: 24,
    }),
    [subject, period],
  )
  const search = useBookSearch(query, discovery)
  const items = search.data?.pages.flatMap((page) => page.results) ?? []
  const library = useLibraryBooks()
  const held = new Map((library.data ?? []).map((book) => [book.mediaKey, book]))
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

  function update(key: string, value: string, fallback: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== fallback) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  return (
    <>
      <BooksHeader tab="discover" />
      {query ? (
        <FilterBar>
          <span className="font-semibold text-[15px] text-ink">{t('musicSearchResults', { query })}</span>
        </FilterBar>
      ) : (
        <FilterBar>
          <FilterMenu
            label={t('bookSubjectFilter')}
            anyLabel={t('bookTrending')}
            value={subject}
            options={DISCOVER_SUBJECTS.map((value) => ({ value, label: t(`bookSubjects.${value}`) }))}
            onChange={(value) => update('subject', value, '')}
          />
          {subject ? null : (
            <FilterMenu
              label={t('musicPeriod')}
              value={period}
              options={DISCOVER_PERIODS.map((value) => ({ value, label: t(`bookPeriod.${value}`) }))}
              onChange={(value) => update('period', value, 'weekly')}
            />
          )}
        </FilterBar>
      )}
      {search.isPending ? <PosterGridSkeleton /> : null}
      {search.error ? <EmptyList>{t('bookDiscoverFailed')}</EmptyList> : null}
      {search.data && items.length === 0 ? <EmptyList>{t('bookDiscoverEmpty')}</EmptyList> : null}
      {items.length > 0 ? (
        <PosterGrid label={t('filmsTabDiscover')}>
          {items.map((item) => {
            const own = held.get(item.mediaKey)
            return (
              <BookPoster
                key={item.mediaKey}
                to={bookPath(item.mediaKey)}
                mediaKey={item.mediaKey}
                title={item.title}
                author={item.authors[0] ?? null}
                coverUrl={item.coverUrl}
                sub={own ? libraryLine(own, null, t) : item.firstPublishYear ? String(item.firstPublishYear) : null}
              />
            )
          })}
        </PosterGrid>
      ) : null}
      <div ref={sentinel} aria-hidden="true" className="h-px" />
    </>
  )
}

/** Books → Saved: the books the member bookmarked, held or not. */
export function BooksSavedPage() {
  const { t } = useTranslation()
  const { items, loading } = useLibrary()
  const saved = items.filter((item) => item.kind === 'book' && item.savedAt)
  const library = useLibraryBooks()
  const held = new Map((library.data ?? []).map((book) => [book.mediaKey, book]))
  return (
    <>
      <BooksHeader tab="saved" />
      <FilterBar count={loading ? null : t('bookCount', { count: saved.length })}>{null}</FilterBar>
      {loading ? <PosterGridSkeleton /> : null}
      {!loading && saved.length === 0 ? (
        <EmptyList
          action={
            <Link to={booksTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('bookLibraryEmptyAction')}
            </Link>
          }
        >
          {t('bookSavedEmpty')}
        </EmptyList>
      ) : null}
      {saved.length > 0 ? (
        <PosterGrid label={t('filmsTabSaved')}>
          {saved.map((item) => {
            const own = held.get(item.mediaKey)
            return own ? (
              <BookPoster
                key={item.mediaKey}
                to={bookPath(own.mediaKey, lastFormat(own))}
                mediaKey={own.mediaKey}
                title={own.title}
                author={own.authors[0] ?? null}
                coverUrl={own.coverUrl}
                sub={libraryLine(own, null, t)}
              />
            ) : (
              <SavedBookPoster key={item.mediaKey} mediaKey={item.mediaKey} />
            )
          })}
        </PosterGrid>
      ) : null}
    </>
  )
}

/** A saved book the drive does not hold: its details are read from Open Library first. */
export function SavedBookPoster({ mediaKey }: { mediaKey: string }) {
  const details = useBookDetails(mediaKey)
  const book = details.data
  if (!book) {
    return (
      <div aria-busy="true">
        <Skeleton className="aspect-[2/3] w-full rounded-[10px] bg-glass" />
        <Skeleton className="mt-2.5 h-4 w-3/4 bg-glass" />
      </div>
    )
  }
  return (
    <BookPoster
      to={bookPath(mediaKey)}
      mediaKey={mediaKey}
      title={book.title}
      author={book.authors[0] ?? null}
      coverUrl={book.coverUrl}
      sub={book.firstPublishYear ? String(book.firstPublishYear) : null}
    />
  )
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}
