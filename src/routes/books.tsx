import { bookAuthorIdFromKey } from '@shared/book-address'
import type { BookFormat, LibraryBook } from '@shared/types/library'
import type { LibraryStateItem } from '@shared/types/shelf'
import { useMemo } from 'react'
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
import { FollowedGrid } from '@/components/follows/followed-grid'
import {
  EmptyList,
  FilterBar,
  FilterMenu,
  PosterGrid,
  PosterGridSkeleton,
  Segments,
} from '@/components/title/films-chrome'
import { useLibrary } from '@/contexts/library'
import { useLibraryBooks } from '@/hooks/use-book-queries'
import { useSubscriptions } from '@/hooks/use-subscription-queries'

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
  const authors = useSubscriptions('author', view === 'authors')
  const authorTotal = authors.data?.length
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
        <FollowedGrid
          subject="author"
          query={authors}
          label={t('bookSavedViewAuthors')}
          pathOf={(follow) => {
            const id = bookAuthorIdFromKey(follow.subjectKey)
            return id ? authorPath(id) : booksTabPaths.saved
          }}
          empty={t('bookFollowedAuthorsEmpty')}
        />
      ) : (
        <SavedBooks saved={saved} loading={loading} />
      )}
    </>
  )
}

function SavedBooks({ saved, loading }: { saved: LibraryStateItem[]; loading: boolean }) {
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
            const own = item.heldBook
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
              <SavedBookPoster key={item.mediaKey} item={item} />
            )
          })}
        </PosterGrid>
      ) : null}
    </>
  )
}

/** A saved book the drive does not hold, marked so, with its item's card. */
function SavedBookPoster({ item }: { item: LibraryStateItem }) {
  const { t } = useTranslation()
  const { mediaKey, readingCard } = item
  const book = readingCard?.kind === 'book' ? readingCard : null
  return (
    <BookPoster
      to={bookPath(mediaKey)}
      mediaKey={mediaKey}
      title={book?.title ?? mediaKey.split(':').at(-1) ?? mediaKey}
      {...(book ? leadAuthor(book) : { author: null })}
      coverUrl={book?.coverUrl ?? null}
      sub={[book?.firstPublishYear ? String(book.firstPublishYear) : null, t('searchNotInLibrary')]
        .filter(Boolean)
        .join(' · ')}
    />
  )
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value !== null && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}
