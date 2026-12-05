import { bookKeyFromAddress } from '@shared/book-address'
import type { BookDetails, BookFormat, LibraryBookDetails, LibraryBookFile, RequestSummary } from '@shared/types'
import {
  BookOpen,
  ChevronDown,
  Clock3,
  Copy,
  Download,
  Ellipsis,
  ExternalLink,
  Headphones,
  Play,
  Search,
} from 'lucide-react'
import { Fragment, type ReactNode, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { authorPath, bookPath, formatSize, readerPath } from '@/components/books/book-format'
import { BookCover, BookMarkIcon, BookPoster } from '@/components/books/books-chrome'
import { RequestRefusal, useRequestComposer } from '@/components/requests/request-composer'
import { EmptyList } from '@/components/title/films-chrome'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/contexts/auth'
import { useLibrary } from '@/contexts/library'
import { useMusicPlayer } from '@/contexts/music-player'
import { useReleaseSearchTasks } from '@/contexts/release-search-tasks'
import {
  audiobookChapters,
  audiobookParts,
  useAudiobookFileChapters,
  useLibraryBook,
  useLibraryBooks,
  usePlayAudiobook,
} from '@/hooks/use-book-queries'
import { isRequestDownloadActive, requestProgress, useActivityRequests } from '@/hooks/use-request-queries'
import { useBookAuthorWorks, useBookDetails } from '@/hooks/use-resource-queries'
import { getBookReleaseSearchContext } from '@/lib/release-search-context'
import { cn } from '@/lib/utils'
import { ActionSibling, brandClassName, primaryClassName, quietClassName, TopBar } from '@/routes/title-page'

const menuItemClassName = 'gap-2.5 rounded-lg px-2.5 py-2 text-[14px]'

/**
 * A book (book.html): the cover-tinted header with the format switch, Ebook or Audiobook (`?f=audio`),
 * each with its own place. A held ebook reads in the browser by default and can be downloaded; a held
 * audiobook plays in the mini player by chapter. A format the drive does not hold offers Get it.
 */
export function BookPage() {
  const { t } = useTranslation()
  const { key: address = '' } = useParams()
  const key = bookKeyFromAddress(address) ?? ''
  const [params, setParams] = useSearchParams()
  const format: BookFormat = params.get('f') === 'audio' ? 'audiobook' : 'ebook'
  const details = useBookDetails(key)
  // An address that names no book shows nothing, not the book shown before it.
  const book = key ? (details.data ?? null) : null
  const navigate = useNavigate()
  const { search } = useLocation()
  // An ISBN or Douban address AirMeta maps to an Open Library work goes by that work, so requests
  // and the library see one book.
  const canonical = book && !details.isPlaceholderData && book.mediaKey !== key ? book.mediaKey : null
  useEffect(() => {
    if (canonical) navigate(`${bookPath(canonical)}${search}`, { replace: true })
  }, [canonical, navigate, search])
  const { user } = useAuth()
  const requests = useActivityRequests(user.id)
  const request =
    requests.data?.items.find(
      (item) => item.mediaKey === key && (item.bookFormat ?? 'ebook') === format && item.stage !== 'rejected',
    ) ?? null
  const library = useLibraryBook(key, Boolean(request))
  const held = library.data ?? null
  const files = held?.files.filter((file) => file.format === format) ?? []

  if (key && details.isPending) return <BookSkeleton />
  if (!book) {
    return (
      <>
        <TopBar />
        <div className="pt-16">
          <EmptyList>{details.error instanceof Error ? details.error.message : t('mediaNotFound')}</EmptyList>
        </div>
      </>
    )
  }

  function choose(next: BookFormat) {
    setParams(
      (current) => {
        const copy = new URLSearchParams(current)
        if (next === 'audiobook') copy.set('f', 'audio')
        else copy.delete('f')
        return copy
      },
      { replace: true },
    )
  }

  const progress = held?.book.progress.find((item) => item.format === format) ?? null
  // Details cached by an older API may lack subjects.
  const subject = held?.book.subjects[0] ?? book.subjects?.[0] ?? null
  const meta = [
    book.firstPublishYear,
    subject,
    book.pageCount ? t('bookPageCount', { count: book.pageCount }) : null,
    book.publisher,
    book.series,
    ...fileFacts(files, format, t),
  ]
    .filter(Boolean)
    .join(' · ')
  // Each author links to their page when the source names them by id.
  const authors = book.authorRefs?.length ? book.authorRefs : book.authors.map((name) => ({ name, id: null }))
  const lead = authors[0] ?? null
  const translators = book.translators?.length ? t('bookTranslatedBy', { names: book.translators.join(', ') }) : null

  return (
    <div className="relative">
      <TopBar />
      <div className="relative isolate grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] sm:pb-9 lg:grid-cols-[260px_1fr] lg:gap-11">
        {book.coverUrl ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 -z-10 bg-center bg-cover opacity-30 blur-[70px] saturate-[1.2] [mask-image:linear-gradient(black_30%,transparent)]"
            style={{ backgroundImage: `url(${book.coverUrl})` }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[linear-gradient(0deg,var(--ground),color-mix(in_srgb,var(--ground)_20%,transparent))]"
        />
        <BookCover
          url={book.coverUrl}
          className="mx-auto aspect-[2/3] w-[180px] rounded-lg shadow-[0_24px_60px_color-mix(in_srgb,var(--shadow)_55%,transparent)] sm:mx-0 sm:w-[200px] lg:w-[260px]"
        />
        <div className="min-w-0">
          <h1 className="font-bold text-[34px] text-ink leading-none tracking-[-0.02em] sm:text-[52px]">
            {book.title}
          </h1>
          {book.originalTitle ? <div className="mt-2 text-[15px] text-ink-3">{book.originalTitle}</div> : null}
          <div className="mt-2.5 font-semibold text-[17px] text-ink">
            {authors.length === 0
              ? t('unknown')
              : authors.slice(0, 3).map((author, index) => (
                  <Fragment key={`${author.id ?? ''}${author.name}`}>
                    {index > 0 ? ', ' : null}
                    {author.id ? (
                      <Link to={authorPath(author.id)} className="hover:underline">
                        {author.name}
                      </Link>
                    ) : (
                      author.name
                    )}
                  </Fragment>
                ))}
            {translators ? ` · ${translators}` : null}
          </div>
          <fieldset aria-label={t('bookFormat')} className="mt-4 inline-flex rounded-[10px] border-0 bg-glass p-[3px]">
            {(['ebook', 'audiobook'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={format === value}
                onClick={() => choose(value)}
                className={cn(
                  'inline-flex h-8 items-center gap-[7px] rounded-lg px-3.5 font-semibold text-[14px] text-ink-2 transition-colors hover:text-ink',
                  format === value && 'bg-glass-hover text-ink',
                )}
              >
                {value === 'ebook' ? (
                  <BookOpen className="size-[15px]" aria-hidden="true" />
                ) : (
                  <Headphones className="size-[15px]" aria-hidden="true" />
                )}
                {t(value)}
              </button>
            ))}
          </fieldset>
          {meta ? <div className="mt-2.5 text-[14px] text-ink-2 tabular-nums">{meta}</div> : null}
          {book.rating ? <BookRatingLine rating={book.rating} /> : null}
          {progress ? (
            <div className="mt-3.5 flex items-center gap-2.5 text-[13px] text-ink-2">
              <span className="h-1 w-[180px] overflow-hidden rounded-sm bg-glass">
                <span className="block h-full rounded-sm bg-brand" style={{ width: `${progress.fraction * 100}%` }} />
              </span>
              <span className="tabular-nums">
                {[
                  t(format === 'audiobook' ? 'bookListenedPercent' : 'bookReadPercent', {
                    percent: Math.round(progress.fraction * 100),
                  }),
                  progress.chapter,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
          ) : null}
          <BookActions
            book={book}
            held={held}
            files={files}
            format={format}
            request={request}
            started={Boolean(progress)}
          />
          {book.description ? (
            <p className="mt-[22px] max-w-[62ch] whitespace-pre-line text-[16px] text-ink-2 leading-[1.7]">
              {book.description}
            </p>
          ) : null}
        </div>
      </div>
      {format === 'audiobook' && held && files.length > 0 ? <ChapterList details={held} /> : null}
      {lead?.id ? <MoreByAuthor author={lead.name} authorId={lead.id} current={book.mediaKey} /> : null}
    </div>
  )
}

/** A reader score: `Douban 8.9 · 519,786 ratings`, linking to where it was given. */
function BookRatingLine({ rating }: { rating: NonNullable<BookDetails['rating']> }) {
  const { t, i18n } = useTranslation()
  const votes = new Intl.NumberFormat(i18n.language).format(rating.votes)
  const label = (
    <>
      <span className="font-semibold text-ink">{t(`bookRatingSource_${rating.source}`)}</span>{' '}
      <span className="font-semibold text-ink">{rating.value.toFixed(1)}</span>
      <span className="text-ink-3">/{rating.scale}</span>
      <span className="text-ink-3"> · {t('bookRatingVotes', { count: rating.votes, votes })}</span>
    </>
  )
  return (
    <div className="mt-1.5 text-[14px] tabular-nums">
      {rating.url ? (
        <a href={rating.url} target="_blank" rel="noreferrer" className="hover:underline">
          {label}
        </a>
      ) : (
        label
      )}
    </div>
  )
}

/** The format's facts: `EPUB · 2.1 MB` for an ebook, `M4B · 412 MB · 14 chapters` for an audiobook. */
function fileFacts(
  files: LibraryBookFile[],
  format: BookFormat,
  t: (key: string, options?: Record<string, unknown>) => string,
): string[] {
  if (files.length === 0) return []
  if (format === 'ebook') {
    const [first] = files
    return [first.fileFormat.toUpperCase(), formatSize(first.sizeBytes)]
  }
  const size = files.reduce((total, file) => total + file.sizeBytes, 0)
  const kinds = [...new Set(files.map((file) => file.fileFormat.toUpperCase()))].join('/')
  return [kinds, formatSize(size), files.length > 1 ? t('bookPartCount', { count: files.length }) : null].filter(
    (item): item is string => Boolean(item),
  )
}

function BookActions({
  book,
  held,
  files,
  format,
  request,
  started,
}: {
  book: BookDetails
  held: LibraryBookDetails | null
  files: LibraryBookFile[]
  format: BookFormat
  request: RequestSummary | null
  started: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const location = useLocation()
  const { startTask } = useReleaseSearchTasks()
  const library = useLibrary()
  const player = useMusicPlayer()
  const { requestItem, pending, refusalFor } = useRequestComposer()
  const inner = useAudiobookFileChapters(held?.files ?? [])
  const playAudiobook = usePlayAudiobook(held, inner.data ?? [])
  const status = library.getResourceStatus({ mediaKey: book.mediaKey, kind: 'book' })
  const listening = format === 'audiobook' && player.book?.session.bookKey === book.mediaKey

  function copy(url: string) {
    void navigator.clipboard.writeText(url).then(
      () => toast.success(t('bookLinkCopied')),
      () => toast.error(t('bookLinkCopyFailed')),
    )
  }

  let primary: ReactNode
  let menu: ReactNode = null
  if (files.length > 0 && format === 'ebook') {
    const [first] = files
    primary = (
      <button
        type="button"
        onClick={() => navigate(readerPath(book.mediaKey))}
        className={cn(primaryClassName, brandClassName, 'rounded-r-none')}
      >
        <BookOpen className="size-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{started ? t('bookContinueReading') : t('bookStartReading')}</span>
      </button>
    )
    menu = (
      <>
        <DropdownMenuItem className={menuItemClassName} onClick={() => navigate(readerPath(book.mediaKey, first.id))}>
          <BookOpen strokeWidth={1.8} />
          <span className="flex-1">{t('bookReadInBrowser')}</span>
          <span className="text-[12px] text-ink-3">{t('bookDefault')}</span>
        </DropdownMenuItem>
        {files.map((file) => (
          <DropdownMenuItem
            key={file.id}
            className={menuItemClassName}
            onClick={() => window.open(file.downloadUrl, '_self')}
          >
            <Download strokeWidth={1.8} />
            <span className="flex-1">{t('bookDownloadFormat', { format: file.fileFormat.toUpperCase() })}</span>
            <span className="text-[12px] text-ink-3 tabular-nums">{formatSize(file.sizeBytes)}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem className={menuItemClassName} onClick={() => copy(first.downloadUrl)}>
          <Copy strokeWidth={1.8} />
          {t('bookCopyDownloadLink')}
        </DropdownMenuItem>
      </>
    )
  } else if (files.length > 0) {
    const size = files.reduce((total, file) => total + file.sizeBytes, 0)
    primary = (
      <button
        type="button"
        // A loaded audiobook resumes where the player is; otherwise it starts from the saved place.
        onClick={() => {
          if (!listening) playAudiobook()
          else if (!player.playing) player.toggle()
        }}
        className={cn(primaryClassName, brandClassName, 'rounded-r-none')}
      >
        <Play className="size-5 shrink-0 fill-current" aria-hidden="true" />
        <span className="min-w-0 truncate">
          {started || listening ? t('bookContinueListening') : t('bookStartListening')}
        </span>
      </button>
    )
    menu = (
      <>
        <DropdownMenuItem className={menuItemClassName} onClick={() => playAudiobook()}>
          <Headphones strokeWidth={1.8} />
          <span className="flex-1">{t('bookListenInBrowser')}</span>
          <span className="text-[12px] text-ink-3">{t('bookDefault')}</span>
        </DropdownMenuItem>
        {files.length === 1 ? (
          <DropdownMenuItem className={menuItemClassName} onClick={() => window.open(files[0].downloadUrl, '_self')}>
            <Download strokeWidth={1.8} />
            <span className="flex-1">{t('bookDownloadFormat', { format: files[0].fileFormat.toUpperCase() })}</span>
            <span className="text-[12px] text-ink-3 tabular-nums">{formatSize(size)}</span>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem className={menuItemClassName} onClick={() => copy(files[0].contentUrl)}>
          <Copy strokeWidth={1.8} />
          {t('bookCopyStreamLink')}
        </DropdownMenuItem>
      </>
    )
  } else if (request) {
    primary = <RequestState request={request} />
  } else {
    primary = (
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          requestItem(
            { mediaKey: book.mediaKey, kind: 'book', title: book.title, bookFormat: format },
            { inline: true },
          )
        }
        className={cn(primaryClassName, brandClassName, 'disabled:opacity-70')}
      >
        <Download className="size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
        {format === 'audiobook' ? t('bookGetAudiobook') : t('bookGetEbook')}
      </button>
    )
  }

  return (
    <>
      {/* On a phone the primary action takes its own row, with the quiet actions under it. */}
      <div className="relative mt-6 flex flex-wrap items-start gap-3 sm:flex-nowrap">
        <div className="flex min-w-0 max-sm:basis-full">
          {primary}
          {menu ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t('bookMoreWays')}
                title={t('bookMoreWays')}
                className="grid h-[52px] w-11 shrink-0 place-items-center rounded-r-xl border-[color-mix(in_srgb,var(--brand-ink)_20%,transparent)] border-l bg-brand text-brand-ink hover:brightness-105 focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
              >
                <ChevronDown className="size-5" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" sideOffset={8} className="w-72 rounded-xl p-1.5">
                {menu}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        <ActionSibling
          label={status === 'none' ? t('bookSave') : t('bookUnsave')}
          pressed={status !== 'none'}
          aria-pressed={status !== 'none'}
          onClick={() =>
            void library.setResourceStatus(
              { mediaKey: book.mediaKey, kind: 'book', readingPreview: { title: book.title, coverUrl: book.coverUrl } },
              status === 'none' ? 'saved' : 'none',
            )
          }
        >
          <BookMarkIcon status={status} className="size-[22px]" />
        </ActionSibling>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <ActionSibling label={t('searchDownloads')}>
                <Search className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
              </ActionSibling>
            }
          />
          <DropdownMenuContent align="end" sideOffset={8} className="w-48 rounded-xl p-1.5">
            {(['ebook', 'audiobook'] as const).map((target) => (
              <DropdownMenuItem
                key={target}
                className={menuItemClassName}
                onClick={() =>
                  // Searches in the background; the results open from the notification when it ends.
                  startTask({
                    ...getBookReleaseSearchContext(book, target),
                    resultPath: `${bookPath(book.mediaKey)}/releases/${target}`,
                    originPath: `${location.pathname}${location.search}`,
                  })
                }
              >
                <Search strokeWidth={1.8} />
                {t(target)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <ActionSibling label={t('more')}>
                <Ellipsis className="size-[22px]" strokeWidth={1.8} aria-hidden="true" />
              </ActionSibling>
            }
          />
          <DropdownMenuContent align="end" sideOffset={8} className="w-64 rounded-xl p-1.5">
            <DropdownMenuItem
              className={menuItemClassName}
              onClick={() =>
                void library.setResourceStatus(
                  {
                    mediaKey: book.mediaKey,
                    kind: 'book',
                    readingPreview: { title: book.title, coverUrl: book.coverUrl },
                  },
                  status === 'watched' ? 'saved' : 'watched',
                )
              }
            >
              <BookMarkIcon status="watched" className="size-4" />
              {status === 'watched' ? t('bookMarkUnfinished') : t('bookMarkFinished')}
            </DropdownMenuItem>
            {files.length > 0 ? (
              <DropdownMenuItem
                className={menuItemClassName}
                disabled={pending || Boolean(request)}
                onClick={() =>
                  requestItem(
                    { mediaKey: book.mediaKey, kind: 'book', title: book.title, bookFormat: format },
                    { inline: true },
                  )
                }
              >
                <Download strokeWidth={1.8} />
                {t('bookGetAnotherCopy')}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              className={menuItemClassName}
              onClick={() =>
                window.open(
                  book.mediaKey.startsWith('doubanbook:')
                    ? `https://book.douban.com/subject/${book.mediaKey.split(':').at(-1)}/`
                    : `https://openlibrary.org/works/${book.mediaKey.split(':').at(-1)}`,
                  '_blank',
                  'noopener,noreferrer',
                )
              }
            >
              <ExternalLink strokeWidth={1.8} />
              {t(book.mediaKey.startsWith('doubanbook:') ? 'bookOpenDouban' : 'bookOpenOpenLibrary')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <RequestRefusal message={refusalFor({ mediaKey: book.mediaKey, bookFormat: format })} className="mt-3" />
    </>
  )
}

/** Where the member's request for this format stands, as a quiet primary action. */
function RequestState({ request }: { request: RequestSummary }) {
  const { t } = useTranslation()
  if (request.stage === 'downloading' || isRequestDownloadActive(request)) {
    const progress = requestProgress(request)
    return (
      <span className={cn(primaryClassName, quietClassName)}>
        <Download className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="truncate tabular-nums">
          {progress === null ? t('titleArriving') : `${t('titleArriving')} · ${progress}%`}
        </span>
      </span>
    )
  }
  if (request.stage === 'pending') {
    return (
      <span title={t('titleAwaitingApprovalHint')} className={cn(primaryClassName, quietClassName)}>
        <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        {t('titleAwaitingApproval')}
      </span>
    )
  }
  return (
    <span title={t('titleAwaitingReleaseHint')} className={cn(primaryClassName, quietClassName)}>
      <Clock3 className="size-5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
      {request.stage === 'completed' ? t('bookFiling') : t('titleAwaitingRelease')}
    </span>
  )
}

/** The audiobook's chapters (book.html .chs): the playing one is marked; a row plays from it. */
function ChapterList({ details }: { details: LibraryBookDetails }) {
  const { t } = useTranslation()
  const player = useMusicPlayer()
  const inner = useAudiobookFileChapters(details.files)
  const playAudiobook = usePlayAudiobook(details, inner.data ?? [])
  const parts = audiobookParts(details.files)
  const chapters = audiobookChapters(parts, inner.data ?? [])
  const loaded = player.book?.session.bookKey === details.book.mediaKey ? player.book : null
  const saved = details.book.progress.find((item) => item.format === 'audiobook')
  const savedPart = saved ? parts.findIndex((part) => part.id === saved.fileId) : -1
  const current = loaded
    ? loaded.chapter
    : savedPart >= 0
      ? lastChapterBefore(chapters, savedPart, Number(saved?.location) || 0)
      : -1
  return (
    <section aria-label={t('bookChapters')} className="px-4 pb-8 sm:px-[56px]">
      <h2 className="mb-2.5 font-bold text-[20px] text-ink">{t('bookChapters')}</h2>
      <ol>
        {chapters.map((chapter, index) => {
          const next = chapters[index + 1]
          const minutes = next && next.part === chapter.part ? Math.round((next.start - chapter.start) / 60) : null
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: chapters may share a title; their order is their identity
            <li key={index}>
              <button
                type="button"
                onClick={() => playAudiobook(index)}
                aria-current={index === current ? 'true' : undefined}
                className={cn(
                  'grid h-12 w-full grid-cols-[48px_minmax(0,1fr)_80px] items-center gap-3 rounded-[10px] px-3 text-left text-[15px] text-ink hover:bg-glass',
                  current > index && 'text-ink-3',
                  index === current && 'font-bold',
                )}
              >
                <span className="grid place-items-center text-[14px] text-ink-3 tabular-nums">
                  {index === current ? <Play className="size-4 fill-current text-ink" aria-hidden="true" /> : index + 1}
                </span>
                <span className="truncate">{chapter.title}</span>
                <span className="text-right text-[14px] text-ink-3 tabular-nums">
                  {minutes ? t('bookMinutes', { count: minutes }) : ''}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function lastChapterBefore(chapters: ReturnType<typeof audiobookChapters>, part: number, seconds: number): number {
  let found = 0
  chapters.forEach((chapter, index) => {
    if (chapter.part < part || (chapter.part === part && chapter.start <= seconds)) found = index
  })
  return found
}

/** Other works by the author (book.html "more"), from Open Library; the ones the drive holds say so. */
/** The author's other works, read by the author's id so that another author with the same name is not mixed in. */
function MoreByAuthor({ author, authorId, current }: { author: string; authorId: string; current: string }) {
  const { t } = useTranslation()
  const works = useBookAuthorWorks(authorId, 12)
  const library = useLibraryBooks()
  const held = new Set((library.data ?? []).map((book) => book.mediaKey))
  const items = (works.data?.pages[0]?.results ?? []).filter((item) => item.mediaKey !== current)
  if (items.length === 0) return null
  return (
    <section aria-label={t('bookMoreBy', { author })} className="pb-12">
      <h2 className="px-4 font-bold text-[20px] text-ink sm:px-[56px]">
        <Link to={authorPath(authorId)} className="hover:underline">
          {t('bookMoreBy', { author })}
        </Link>
      </h2>
      <div className="grid grid-cols-3 gap-x-2.5 gap-y-[18px] px-4 pt-3 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))] sm:gap-x-[18px] sm:px-[56px]">
        {items.slice(0, 8).map((item) => (
          <BookPoster
            key={item.mediaKey}
            to={bookPath(item.mediaKey)}
            mediaKey={item.mediaKey}
            title={item.title}
            author={item.authors[0] ?? null}
            coverUrl={item.coverUrl}
            sub={
              held.has(item.mediaKey)
                ? t('bookInLibrary')
                : item.firstPublishYear
                  ? String(item.firstPublishYear)
                  : null
            }
          />
        ))}
      </div>
    </section>
  )
}

function BookSkeleton() {
  return (
    <div className="relative">
      <TopBar />
      <div className="grid grid-cols-1 items-end gap-6 px-4 pt-20 pb-6 sm:grid-cols-[200px_1fr] sm:gap-10 sm:px-[56px] sm:pt-[100px] lg:grid-cols-[260px_1fr]">
        <Skeleton className="mx-auto aspect-[2/3] w-[180px] rounded-lg bg-glass sm:mx-0 sm:w-[200px] lg:w-[260px]" />
        <div>
          <Skeleton className="h-12 w-2/3 bg-glass" />
          <Skeleton className="mt-4 h-5 w-1/3 bg-glass" />
          <Skeleton className="mt-6 h-[52px] w-56 rounded-xl bg-glass" />
        </div>
      </div>
    </div>
  )
}
