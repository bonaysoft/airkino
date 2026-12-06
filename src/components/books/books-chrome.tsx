import { Bookmark, BookmarkCheck, BookOpen, CircleCheckBig } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { authorPath } from '@/components/books/book-format'
import { KindHeader } from '@/components/title/films-chrome'
import { type MediaStatus, useLibrary } from '@/contexts/library'
import { cn } from '@/lib/utils'

export type BooksTab = 'library' | 'discover' | 'saved'

export const booksTabPaths: Record<BooksTab, string> = {
  library: '/books',
  discover: '/books/discover',
  saved: '/books/saved',
}

/** The Books top bar (books.html): Library, Discover and Saved, like Films & Series and Music. */
export function BooksHeader({ tab }: { tab: BooksTab }) {
  const { t } = useTranslation()
  const tabs: Array<[BooksTab, string]> = [
    ['library', t('filmsTabLibrary')],
    ['discover', t('filmsTabDiscover')],
    ['saved', t('filmsTabSaved')],
  ]
  return (
    <KindHeader
      title={t('navBooks')}
      tabs={tabs.map(([key, label]) => ({ to: booksTabPaths[key], label, current: key === tab }))}
    />
  )
}

/** A 2:3 book cover, or a quiet book glyph when the book has none. */
export function BookCover({ url, className }: { url: string | null; className?: string }) {
  if (!url) {
    return (
      <span className={cn('grid place-items-center bg-ground-raise text-ink-3', className)}>
        <BookOpen className="size-1/4" strokeWidth={1.5} aria-hidden="true" />
      </span>
    )
  }
  return (
    <img
      src={url}
      alt=""
      // Some cover hosts refuse an image asked for from another site's page.
      referrerPolicy="no-referrer"
      loading="lazy"
      className={cn('object-cover', className)}
      onError={(event) => {
        event.currentTarget.style.visibility = 'hidden'
      }}
    />
  )
}

/**
 * A book poster (books.html .poster): the cover with the save mark in its corner, the title, the
 * author and a line naming the formats held and where the member is.
 */
export function BookPoster({
  to,
  mediaKey,
  title,
  author,
  coverUrl,
  sub,
  subTone,
  authorId,
}: {
  to: string
  mediaKey: string
  /** The author's page id; their name links there when it is known. */
  authorId?: string | null
  title: string
  /** Left out on the author's own page, where it says nothing new. */
  author?: string | null
  coverUrl: string | null
  sub?: string | null
  /** The sub line tells a state: the library holds the book, or is getting it. */
  subTone?: 'ready' | 'in-flight'
}) {
  const { t } = useTranslation()
  const library = useLibrary()
  const input = { mediaKey, kind: 'book' as const, readingPreview: { title, coverUrl } }
  const status = library.getResourceStatus(input)
  const next: MediaStatus = status === 'none' ? 'saved' : 'none'
  const linked = author && authorId ? { name: author, id: authorId } : null
  return (
    <div className="group/poster relative min-w-0">
      <Link to={to} className="block focus-visible:outline-none">
        <div className="relative aspect-[2/3] overflow-hidden rounded-[10px] bg-ground-raise shadow-[0_12px_28px_color-mix(in_srgb,var(--shadow)_45%,transparent)] transition-transform duration-300 ease-out-quint group-hover/poster:-translate-y-1 group-focus-within/poster:outline-2 group-focus-within/poster:outline-brand">
          <BookCover url={coverUrl} className="size-full" />
        </div>
        <b className="mt-2.5 block truncate font-semibold text-[14px] text-ink">{title}</b>
        {linked ? null : (
          <>
            {author === undefined ? null : (
              <span className="mt-0.5 block truncate text-[13px] text-ink-3">{author ?? t('unknown')}</span>
            )}
            {sub ? (
              <span
                className={cn(
                  'mt-px block truncate text-[13px] text-ink-3 tabular-nums',
                  subTone === 'ready' && 'text-ready',
                  subTone === 'in-flight' && 'text-in-flight',
                )}
              >
                {sub}
              </span>
            ) : null}
          </>
        )}
      </Link>
      {linked ? (
        <>
          <Link
            to={authorPath(linked.id)}
            className="mt-0.5 block max-w-full truncate text-[13px] text-ink-3 hover:text-ink hover:underline"
          >
            {linked.name}
          </Link>
          {sub ? (
            <span
              className={cn(
                'mt-px block truncate text-[13px] text-ink-3 tabular-nums',
                subTone === 'ready' && 'text-ready',
                subTone === 'in-flight' && 'text-in-flight',
              )}
            >
              {sub}
            </span>
          ) : null}
        </>
      ) : null}
      <button
        type="button"
        data-theme="dark"
        aria-label={status === 'none' ? t('bookSave') : t('bookUnsave')}
        aria-pressed={status !== 'none'}
        onClick={() => void library.setResourceStatus(input, next)}
        className={cn(
          'absolute top-1.5 right-1.5 grid size-9 place-items-center text-ink drop-shadow-[0_1px_4px_color-mix(in_srgb,var(--shadow)_70%,transparent)] transition-opacity focus-visible:opacity-100',
          status === 'none' && 'opacity-0 group-hover/poster:opacity-100',
        )}
      >
        <BookMarkIcon status={status} />
      </button>
    </div>
  )
}

export function BookMarkIcon({ status, className }: { status: MediaStatus; className?: string }) {
  const Icon = status === 'watched' ? CircleCheckBig : status === 'saved' ? BookmarkCheck : Bookmark
  return (
    <Icon
      className={cn('size-5', status !== 'none' && 'fill-ink/25', className)}
      strokeWidth={1.8}
      aria-hidden="true"
    />
  )
}
