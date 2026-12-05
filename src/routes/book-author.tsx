import { bookAuthorKey, parseBookAuthorId } from '@shared/book-address'
import {
  AUTHOR_FOLLOW_FORMATS,
  type AuthorFollowFormat,
  type BookAuthorBiography,
  type LibraryBook,
  type Subscription,
} from '@shared/types'
import { Check, UserPlus, UserRound } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { authorPath, bookPath, lastFormat, leadAuthor } from '@/components/books/book-format'
import { BookPoster } from '@/components/books/books-chrome'
import { followLine, useUnfollowAuthor } from '@/components/books/follow-author'
import { EmptyList, PosterGrid, PosterGridSkeleton } from '@/components/title/films-chrome'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryBooksByAuthor } from '@/hooks/use-book-queries'
import { useBookAuthor, useBookAuthorWorks } from '@/hooks/use-resource-queries'
import { useFollow } from '@/hooks/use-subscription-queries'
import { cn } from '@/lib/utils'
import { primaryClassName, quietClassName, TopBar } from '@/routes/title-page'

/**
 * An author (`/books/authors/:id`), like a music artist's page: their photo, name, life years and
 * biography, then the drive's books by them, then the rest of their works to open and get. A Douban
 * author Open Library holds moves to their Open Library id.
 */
export function BookAuthorPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams()
  const valid = parseBookAuthorId(id) !== null
  const details = useBookAuthor(valid ? id : '')
  const navigate = useNavigate()
  const author = valid ? (details.data ?? null) : null
  const state = useLibraryBooksByAuthor(details.isPlaceholderData ? '' : (author?.id ?? ''))
  // Only the answer for this address names where it lives; a placeholder is the previous author's.
  const canonical = author && !details.isPlaceholderData && author.id !== id ? author.id : null
  useEffect(() => {
    if (canonical) navigate(authorPath(canonical), { replace: true })
  }, [canonical, navigate])

  if (valid && details.isPending) return <AuthorSkeleton />
  if (!author) {
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList>{details.error instanceof Error ? details.error.message : t('mediaNotFound')}</EmptyList>
        </div>
      </>
    )
  }
  const years = author.birthYear ? `${author.birthYear}–${author.deathYear ?? ''}` : null
  const facts = [years, ...author.alternateNames.slice(0, 2)].filter(Boolean).join(' · ')

  return (
    <div className="relative">
      <TopBar />
      <div className="relative isolate grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-8 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] sm:pb-10 lg:grid-cols-[240px_1fr]">
        {author.photoUrl ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-center bg-cover opacity-35 blur-[70px] saturate-[1.2] [mask-image:linear-gradient(black_30%,transparent)]"
            style={{ backgroundImage: `url(${author.photoUrl})` }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_20%,transparent))]"
        />
        <AuthorPhoto
          url={author.photoUrl}
          className="mx-auto aspect-[3/4] w-[180px] rounded-xl shadow-[0_24px_60px_color-mix(in_srgb,var(--shadow)_55%,transparent)] sm:mx-0 sm:w-[200px] lg:w-[240px]"
        />
        <div className="min-w-0">
          <small className="font-semibold text-[13px] text-ink-2">{t('bookAuthor')}</small>
          <h1 className="mt-2 font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[52px]">
            {author.name}
          </h1>
          {facts ? <div className="mt-2.5 text-[14px] text-ink-2 tabular-nums">{facts}</div> : null}
          {author.biography ? <AuthorBiography biography={author.biography} /> : null}
          <div className="mt-6 flex gap-3">
            <FollowAuthor
              authorId={author.id}
              name={author.name}
              following={state.data?.follow ?? null}
              loading={state.isPending}
            />
          </div>
        </div>
      </div>
      <AuthorBooks id={author.id} mine={state.data?.items ?? []} />
    </div>
  )
}

/** The drive's books by the author first, then the rest of their works, page by page. */
function AuthorBooks({ id, mine }: { id: string; mine: LibraryBook[] }) {
  const { t } = useTranslation()
  const works = useBookAuthorWorks(id)
  const heldKeys = new Set(mine.map((book) => book.mediaKey))
  const others = (works.data?.pages ?? [])
    .flatMap((page) => page.results)
    .filter((item) => !heldKeys.has(item.mediaKey))

  return (
    <>
      {mine.length > 0 ? (
        <Shelf title={t('bookAuthorInLibrary', { count: mine.length })}>
          {mine.map((book) => (
            <HeldPoster key={book.mediaKey} book={book} />
          ))}
        </Shelf>
      ) : null}
      {works.isPending ? <PosterGridSkeleton count={6} /> : null}
      {works.error ? <EmptyList>{t('bookAuthorWorksFailed')}</EmptyList> : null}
      {others.length > 0 ? (
        <Shelf title={mine.length > 0 ? t('bookAuthorMoreWorks') : t('bookAuthorWorks')}>
          {others.map((item) => {
            const lead = leadAuthor(item)
            return (
              <BookPoster
                key={item.mediaKey}
                to={bookPath(item.mediaKey)}
                mediaKey={item.mediaKey}
                title={item.title}
                // On their own page the author's name leads nowhere new.
                author={lead.author}
                authorId={lead.authorId === id ? null : lead.authorId}
                coverUrl={item.coverUrl}
                sub={item.firstPublishYear ? String(item.firstPublishYear) : null}
              />
            )
          })}
        </Shelf>
      ) : null}
      {works.hasNextPage ? (
        <div className="flex justify-center px-4 pb-14">
          <button
            type="button"
            disabled={works.isFetchingNextPage}
            onClick={() => void works.fetchNextPage()}
            className="h-10 rounded-full bg-glass px-5 font-semibold text-[14px] text-ink transition-colors hover:bg-glass-hover disabled:opacity-60"
          >
            {t('bookAuthorLoadMore')}
          </button>
        </div>
      ) : null}
    </>
  )
}

/**
 * Follow an author, like an artist: their new books are got as they come out, or every earlier one
 * too, in the formats the member picks (an ebook unless they choose otherwise). Once following, the
 * button reads Following and unfollows.
 */
function FollowAuthor({
  authorId,
  name,
  following,
  loading,
}: {
  authorId: string
  name: string
  following: Subscription | null
  loading: boolean
}) {
  const { t } = useTranslation()
  const follow = useFollow()
  const pending = follow.isPending
  const { unfollow, pending: unfollowing } = useUnfollowAuthor()
  const [format, setFormat] = useState<AuthorFollowFormat>('ebook')
  const mediaKey = bookAuthorKey(authorId)
  if (!mediaKey) return null

  if (following) {
    return (
      <button
        type="button"
        aria-pressed="true"
        disabled={unfollowing}
        title={followLine(following, t)}
        onClick={() => unfollow(following)}
        className={cn(primaryClassName, quietClassName, 'disabled:opacity-70')}
      >
        <Check className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
        {t('bookAuthorFollowing')}
      </button>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={pending || loading}
        render={
          <button type="button" className={cn(primaryClassName, quietClassName, 'disabled:opacity-70')}>
            <UserPlus className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
            {t('bookAuthorFollow')}
          </button>
        }
      />
      <DropdownMenuContent align="start" sideOffset={8} className="w-64 rounded-xl p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('bookFollowFormat')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={format} onValueChange={(value) => setFormat(value as AuthorFollowFormat)}>
            {AUTHOR_FOLLOW_FORMATS.map((value) => (
              <DropdownMenuRadioItem key={value} value={value} className="rounded-lg px-2.5 py-2 text-[14px]">
                {t(`bookFollowFormat_${value}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('bookFollowScope')}</DropdownMenuLabel>
          {(['new', 'all'] as const).map((followScope) => (
            <DropdownMenuItem
              key={followScope}
              className="rounded-lg px-2.5 py-2 text-[14px]"
              onClick={() =>
                // Following an author gets their books, as it did before follows could only tell.
                follow.mutate(
                  { subjectKey: mediaKey, mode: 'auto', scope: followScope, bookFormats: format },
                  {
                    onSuccess: () => toast.success(t('bookAuthorFollowed', { name })),
                    onError: (error) => toast.error(error instanceof Error ? error.message : t('requestSubmitFailed')),
                  },
                )
              }
            >
              {followScope === 'new' ? t('bookFollowScopeNew') : t('bookFollowScopeAll')}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function HeldPoster({ book }: { book: LibraryBook }) {
  const { t } = useTranslation()
  return (
    <BookPoster
      to={bookPath(book.mediaKey, lastFormat(book))}
      mediaKey={book.mediaKey}
      title={book.title}
      author={book.authors[0] ?? null}
      coverUrl={book.coverUrl}
      sub={book.firstPublishYear ? `${t('bookInLibrary')} · ${book.firstPublishYear}` : t('bookInLibrary')}
    />
  )
}

function Shelf({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="px-4 pt-2 font-bold text-[20px] text-ink sm:px-[56px]">{title}</h2>
      <PosterGrid>{children}</PosterGrid>
    </section>
  )
}

function AuthorPhoto({ url, className }: { url: string | null; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (!url || failed) {
    return (
      <span className={cn('grid place-items-center bg-ground-raise text-ink-3', className)}>
        <UserRound className="size-1/3" strokeWidth={1.4} aria-hidden="true" />
      </span>
    )
  }
  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      className={cn('object-cover object-top', className)}
      onError={() => setFailed(true)}
    />
  )
}

/** The biography, four lines until the member opens it, naming where it is from. */
function AuthorBiography({ biography }: { biography: BookAuthorBiography }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const source = t(`bookAuthorBioSource_${biography.source}`)
  return (
    <div className="mt-4 max-w-[680px] text-[15px] text-ink-2 leading-[1.6]">
      <p className={cn('whitespace-pre-line', !open && 'line-clamp-4')}>{biography.text}</p>
      <div className="mt-1.5 flex gap-4 font-semibold text-[13px]">
        <button type="button" className="text-ink hover:underline" onClick={() => setOpen(!open)}>
          {open ? t('bookAuthorBioLess') : t('bookAuthorBioMore')}
        </button>
        {biography.url ? (
          <a href={biography.url} target="_blank" rel="noreferrer" className="text-ink-3 hover:underline">
            {source}
          </a>
        ) : (
          <span className="text-ink-3">{source}</span>
        )}
      </div>
    </div>
  )
}

function AuthorSkeleton() {
  return (
    <div className="relative">
      <TopBar />
      <div className="grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] lg:grid-cols-[240px_1fr]">
        <Skeleton className="mx-auto aspect-[3/4] w-[180px] rounded-xl bg-glass sm:mx-0 sm:w-[200px] lg:w-[240px]" />
        <div>
          <Skeleton className="h-4 w-16 bg-glass" />
          <Skeleton className="mt-3 h-12 w-2/3 bg-glass" />
          <Skeleton className="mt-6 h-20 w-full max-w-[680px] bg-glass" />
        </div>
      </div>
    </div>
  )
}
