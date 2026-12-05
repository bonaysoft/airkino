import { bookAuthorIdFromKey } from '@shared/book-address'
import type { BookFormat, LibraryBook, RequestSummary } from '@shared/types'
import { UserRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import {
  authorPath,
  bookPath,
  isFinished,
  lastFormat,
  leadAuthor,
  progressPercent,
} from '@/components/books/book-format'
import { BookPoster, BooksHeader, booksTabPaths } from '@/components/books/books-chrome'
import { followLine, useFollowedAuthors, useUnfollowAuthor } from '@/components/books/follow-author'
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
import { useBookDetails } from '@/hooks/use-resource-queries'

const FORMAT_FILTERS = ['all', 'ebook', 'audiobook'] as const
const STATE_FILTERS = ['reading', 'finished', 'unread'] as const
const SORTS = ['added', 'recent', 'title', 'author'] as const
const SAVED_VIEWS = ['books', 'authors'] as const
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
  if (empty) return <Navigate to={booksTabPaths.discover} replace />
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
      {books.data && items.length === 0 ? <EmptyList>{t('bookFilteredEmpty')}</EmptyList> : null}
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

/** Books → Saved: the books the member bookmarked, held or not, or the authors they follow. */
export function BooksSavedPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const view = pick(params.get('view'), SAVED_VIEWS, 'books')
  const { items, loading } = useLibrary()
  const saved = items.filter((item) => item.kind === 'book' && item.savedAt)
  const library = useLibraryBooks()
  const authors = useFollowedAuthors()
  const held = new Map((library.data ?? []).map((book) => [book.mediaKey, book]))
  const follows = (authors.data?.pages ?? []).flatMap((page) => page.items)
  const authorTotal = authors.data?.pages[0]?.total
  const count =
    view === 'authors'
      ? authorTotal === undefined
        ? null
        : t('bookAuthorCount', { count: authorTotal })
      : loading
        ? null
        : t('bookCount', { count: saved.length })
  return (
    <>
      <BooksHeader tab="saved" />
      <FilterBar count={count}>
        <Segments
          label={t('musicView')}
          value={view}
          options={[
            { value: 'books', label: t('bookSavedViewBooks') },
            { value: 'authors', label: t('bookSavedViewAuthors') },
          ]}
          onChange={(value) =>
            setParams(
              (current) => {
                const next = new URLSearchParams(current)
                if (value === 'books') next.delete('view')
                else next.set('view', value)
                return next
              },
              { replace: true },
            )
          }
        />
      </FilterBar>
      {view === 'authors' ? (
        <FollowedAuthors follows={follows} query={authors} />
      ) : (
        <SavedBooks saved={saved} loading={loading} held={held} />
      )}
    </>
  )
}

function SavedBooks({
  saved,
  loading,
  held,
}: {
  saved: Array<{ mediaKey: string }>
  loading: boolean
  held: Map<string, LibraryBook>
}) {
  const { t } = useTranslation()
  return (
    <>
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

/** Books → Saved → Authors: the authors the member follows, each to open or stop following. */
function FollowedAuthors({
  follows,
  query,
}: {
  follows: RequestSummary[]
  query: ReturnType<typeof useFollowedAuthors>
}) {
  const { t } = useTranslation()
  const { unfollow, pending } = useUnfollowAuthor()
  if (query.isPending) return <PosterGridSkeleton />
  if (follows.length === 0) {
    return <EmptyList>{query.error ? t('bookFollowedAuthorsFailed') : t('bookFollowedAuthorsEmpty')}</EmptyList>
  }
  return (
    <>
      <section
        aria-label={t('bookSavedViewAuthors')}
        className="grid grid-cols-2 gap-x-3 gap-y-6 px-4 pt-3 pb-10 sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:gap-x-[18px] sm:gap-y-8 sm:px-[56px] sm:pt-4 sm:pb-14"
      >
        {follows.map((follow) => {
          const id = bookAuthorIdFromKey(follow.mediaKey)
          return (
            <div key={follow.id} className="min-w-0 text-center">
              <Link to={id ? authorPath(id) : booksTabPaths.saved} className="group/author block">
                <AuthorAvatar url={follow.imageUrl} />
                <b className="mt-2.5 block truncate font-semibold text-[14px] text-ink">{follow.title}</b>
              </Link>
              <span className="mt-0.5 block truncate text-[13px] text-ink-3">
                {follow.status === 'pending' ? t('bookFollowPending') : followLine(follow, t)}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => unfollow(follow)}
                className="mt-2 h-8 rounded-full bg-glass px-3.5 font-semibold text-[13px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-60"
              >
                {t('bookAuthorUnfollow')}
              </button>
            </div>
          )
        })}
      </section>
      {query.hasNextPage ? (
        <div className="flex justify-center px-4 pb-14">
          <button
            type="button"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
            className="h-10 rounded-full bg-glass px-5 font-semibold text-[14px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-60"
          >
            {t('bookAuthorLoadMore')}
          </button>
        </div>
      ) : null}
    </>
  )
}

function AuthorAvatar({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false)
  const frame =
    'block aspect-square w-full overflow-hidden rounded-full bg-ground-raise shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] transition-transform duration-[400ms] ease-out-quint group-hover/author:-translate-y-1'
  if (!url || failed) {
    return (
      <span className={`${frame} grid place-items-center text-ink-3`}>
        <UserRound className="size-1/3" strokeWidth={1.4} aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className={frame}>
      <img
        src={url}
        alt=""
        referrerPolicy="no-referrer"
        className="size-full object-cover object-top"
        onError={() => setFailed(true)}
      />
    </span>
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
      {...leadAuthor(book)}
      coverUrl={book.coverUrl}
      sub={book.firstPublishYear ? String(book.firstPublishYear) : null}
    />
  )
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}
