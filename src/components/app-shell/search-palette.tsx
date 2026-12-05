import { buildTmdbMediaKey } from '@shared/media-key'
import { novelPath } from '@shared/novels'
import type {
  BookSearchItem,
  MediaSearchItem,
  MusicAlbumSearchItem,
  MusicArtistSearchItem,
  MusicSongSearchItem,
  NovelSearchItem,
  PersonSearchItem,
  RequestKind,
  TitleAvailability,
} from '@shared/types'
import { Command as CommandPrimitive } from 'cmdk'
import { History, Search } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { type NavigationItem, visibleNavigationGroups } from '@/components/app-shell/navigation'
import { bookPath } from '@/components/books/book-format'
import { albumPath, artistPath, songPath } from '@/components/music/music-format'
import { NovelAttribution } from '@/components/novels/novel-attribution'
import { quotaRefusal } from '@/components/requests/request-status'
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command'
import { Kbd } from '@/components/ui/kbd'
import { useAuth } from '@/contexts/auth'
import { useAppRuntimeConfig } from '@/hooks/use-admin-queries'
import { useTitlesAvailability } from '@/hooks/use-availability-queries'
import { useGlobalSearch } from '@/hooks/use-global-search'
import { useCreateRequest } from '@/hooks/use-request-queries'
import { getTmdbLanguage } from '@/i18n'
import { ApiError } from '@/lib/api'
import { departmentLabel } from '@/lib/people'
import { readRecentSearches, rememberRecentSearch } from '@/lib/recent-searches'
import { cn } from '@/lib/utils'

type ResultGroup = 'media' | 'people' | 'music' | 'artists' | 'songs' | 'books' | 'novels'
type Scope = 'all' | ResultGroup

const RESULT_GROUPS: ResultGroup[] = ['media', 'people', 'music', 'artists', 'songs', 'books', 'novels']
/**
 * A chooser picks catalog items to request, so it leaves people and artists (to follow, on their
 * page) out, and novels, which are read on their platform.
 */
const PICK_GROUPS: ResultGroup[] = ['media', 'music', 'songs', 'books']
const PREVIEW_LIMIT = 4
const QUERY_DELAY_MS = 250

interface ResultRow {
  key: string
  title: string
  meta: string
  imageUrl: string | null
  /** A poster is 2:3, an album cover square, a person's portrait round. */
  shape: 'poster' | 'square' | 'round'
  /** Whether the library holds it, for films and series. */
  attributionUrl?: string
  held?: boolean
  /** What a chooser hands over; null for a result that cannot be requested, such as a person. */
  item: PickedItem | null
  open: () => void
  /** A one-click Get it beside the row, for a song. */
  get?: PickedItem
}

/** A catalog item chosen in the palette's pick mode. */
export interface PickedItem {
  mediaKey: string
  kind: RequestKind
  title: string
}

/** Turns the palette into a chooser: picking a result hands it over instead of opening it. */
export interface SearchPalettePick {
  onPick: (item: PickedItem) => void
}

export function shortcutLabel() {
  return /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K'
}

/** The ⌘K palette: one search over film & TV, music, books and novels, plus page jumps. */
export function SearchPalette({
  open,
  onOpenChange,
  pick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pick?: SearchPalettePick | null
}) {
  const { t } = useTranslation()
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('searchPaletteTitle')}
      description={t('searchPaletteDescription')}
      className="top-[8vh] max-w-[calc(100%-1.5rem)] gap-0 rounded-[18px]! p-0 shadow-2xl sm:top-24 sm:max-w-[660px]"
    >
      {open ? <SearchPaletteContent onClose={() => onOpenChange(false)} pick={pick ?? null} /> : null}
    </CommandDialog>
  )
}

function SearchPaletteContent({ onClose, pick }: { onClose: () => void; pick: SearchPalettePick | null }) {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const { isAdmin } = useAuth()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [selected, setSelected] = useState('')
  const [scope, setScope] = useState<Scope>('all')
  const novelsEnabled = useAppRuntimeConfig().data?.novelsEnabled === true
  const groups = pick ? PICK_GROUPS : RESULT_GROUPS.filter((group) => group !== 'novels' || novelsEnabled)
  const scopes: Scope[] = ['all', ...groups]
  const [recent, setRecent] = useState(readRecentSearches)
  const create = useCreateRequest()
  const typed = value.trim()
  const query = useDelayedValue(typed, QUERY_DELAY_MS)
  // Results show only once they answer what is typed, so Enter never opens a stale row.
  const settled = query === typed
  const results = useGlobalSearch(query, getTmdbLanguage(i18n.language), novelsEnabled && !pick)
  const pages = pick ? [] : visibleNavigationGroups(isAdmin, novelsEnabled).flatMap((group) => group.items)
  const actionLabel = pick ? t('requestPickerSelect') : t('searchHintOpen')

  function openAndRemember(open: () => void) {
    if (typed) setRecent(rememberRecentSearch(typed))
    onClose()
    open()
  }

  function chooseRow(row: ResultRow) {
    const picked = row.item
    openAndRemember(pick && picked ? () => pick.onPick(picked) : row.open)
  }

  function getRow(item: PickedItem) {
    openAndRemember(() =>
      create.mutate(
        { mediaKey: item.mediaKey },
        {
          onSuccess: () => toast.success(t('requestSubmitted', { title: item.title })),
          onError: (error) =>
            toast.error(
              quotaRefusal(error, t, i18n.language) ??
                (error instanceof ApiError && error.status === 409
                  ? t('requestAlreadyOpen')
                  : error instanceof Error
                    ? error.message
                    : t('requestSubmitFailed')),
            ),
        },
      ),
    )
  }

  function changeQuery(next: string) {
    setValue(next)
    setSelected('')
  }

  function changeScope(next: Scope) {
    setScope(next)
    inputRef.current?.focus()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return
    event.preventDefault()
    const step = event.shiftKey ? scopes.length - 1 : 1
    changeScope(scopes[(scopes.indexOf(scope) + step) % scopes.length])
  }

  const mediaItems = settled ? results.media.items : []
  const held = useTitlesAvailability(
    mediaItems.map((item) => buildTmdbMediaKey(item.kind, item.id)),
    { enabled: !pick },
  )
  const rows: Record<ResultGroup, ResultRow[]> = settled
    ? {
        media: mediaItems.map((item) => mediaRow(item, t, navigate, pick ? undefined : held.data)),
        people: pick ? [] : results.people.items.map((item) => personRow(item, t, navigate)),
        music: results.music.items.map((item) => musicRow(item, t, navigate)),
        artists: pick ? [] : results.artists.items.map((item) => artistRow(item, t, navigate)),
        songs: results.songs.items.map((item) => songRow(item, navigate)),
        books: results.books.items.map((item) => bookRow(item, t, navigate)),
        novels: pick ? [] : results.novels.items.map((item) => novelRow(item, t, navigate)),
      }
    : { media: [], people: [], music: [], artists: [], songs: [], books: [], novels: [] }
  const counts = {
    all: groups.reduce((total, group) => total + rows[group].length, 0),
    media: rows.media.length,
    people: rows.people.length,
    music: rows.music.length,
    artists: rows.artists.length,
    songs: rows.songs.length,
    books: rows.books.length,
    novels: rows.novels.length,
  }
  const matchedPages =
    typed && scope === 'all'
      ? pages.filter((page) => t(page.labelKey).toLocaleLowerCase().includes(typed.toLocaleLowerCase()))
      : []
  const visibleGroups = groups.filter((group) => scope === 'all' || scope === group)
  const isPending = (option: Scope) =>
    !settled || (option === 'all' ? groups.some((group) => results[group].pending) : results[option].pending)
  const failed = (group: ResultGroup) => settled && results[group].failed
  const pending = visibleGroups.some((group) => isPending(group))
  const hasResults = matchedPages.length > 0 || visibleGroups.some((group) => rows[group].length > 0)
  const shownRows = (group: ResultGroup) => (scope === 'all' ? rows[group].slice(0, PREVIEW_LIMIT) : rows[group])
  // cmdk keeps a selection that has left the list, so the palette owns it and falls back to the first option.
  const optionValues = typed
    ? [
        ...matchedPages.map(pageValue),
        ...visibleGroups.flatMap((group) => (failed(group) ? [] : shownRows(group).map((row) => row.key))),
      ]
    : [...recent.map(recentValue), ...pages.map(pageValue)]
  const activeValue = optionValues.includes(selected) ? selected : (optionValues[0] ?? '')
  const groupLabels: Record<ResultGroup, string> = {
    media: t('filmAndTv'),
    people: t('searchPeople'),
    music: t('music'),
    artists: t('musicViewArtists'),
    songs: t('musicViewSongs'),
    books: t('books'),
    novels: t('novels'),
  }
  const scopeLabels: Record<Scope, string> = { all: t('all'), ...groupLabels }

  return (
    <Command
      shouldFilter={false}
      loop
      value={activeValue}
      onValueChange={setSelected}
      onKeyDown={handleKeyDown}
      className="rounded-none! p-0"
    >
      <div className="flex h-[60px] items-center gap-3 border-b px-[18px] text-muted-foreground">
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <CommandPrimitive.Input
          ref={inputRef}
          autoFocus
          value={value}
          onValueChange={changeQuery}
          placeholder={pick ? t('requestPickerPlaceholder') : t('searchPalettePlaceholder')}
          className="h-full min-w-0 flex-1 bg-transparent text-[17px] text-foreground outline-hidden placeholder:text-muted-foreground/80"
        />
        <Kbd className="hidden sm:inline-flex">esc</Kbd>
      </div>

      <fieldset className="airkino-x-scroll flex gap-1.5 overflow-x-auto border-b px-3.5 py-2.5">
        <legend className="sr-only">{t('searchScopes')}</legend>
        {scopes.map((option) => {
          const active = option === scope
          return (
            <button
              key={option}
              type="button"
              aria-pressed={active}
              onClick={() => changeScope(option)}
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 font-medium text-[13px] outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
                active ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground',
              )}
            >
              {scopeLabels[option]}
              {typed && !isPending(option) ? (
                <span className="text-[11.5px] tabular-nums opacity-70">{counts[option]}</span>
              ) : null}
            </button>
          )
        })}
      </fieldset>

      <CommandList className="max-h-[min(560px,62vh)] px-2 pt-1.5 pb-2">
        {typed ? (
          <>
            {matchedPages.length ? (
              <CommandGroup>
                <GroupHeading>{t('searchPages')}</GroupHeading>
                {matchedPages.map((page) => (
                  <PageItem
                    key={page.to}
                    page={page}
                    actionLabel={actionLabel}
                    onOpen={() => openAndRemember(() => navigate(page.to))}
                  />
                ))}
              </CommandGroup>
            ) : null}
            {visibleGroups.map((group) => {
              const items = shownRows(group)
              if (!items.length && !failed(group)) return null
              return (
                <CommandGroup key={group}>
                  <GroupHeading
                    action={
                      scope === 'all' && rows[group].length > PREVIEW_LIMIT ? (
                        <button
                          type="button"
                          onClick={() => changeScope(group)}
                          className="ml-auto rounded font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {t('searchViewAll', { count: rows[group].length })}
                        </button>
                      ) : null
                    }
                  >
                    {groupLabels[group]}
                  </GroupHeading>
                  {failed(group) ? (
                    <p className="px-2.5 py-2 text-muted-foreground text-sm">{t('searchGroupFailed')}</p>
                  ) : (
                    items.map((row) => (
                      <ResultItem
                        key={row.key}
                        row={row}
                        actionLabel={actionLabel}
                        onOpen={() => chooseRow(row)}
                        onGet={pick ? undefined : (item) => getRow(item)}
                      />
                    ))
                  )}
                </CommandGroup>
              )
            })}
            {!hasResults && !visibleGroups.some(failed) ? (
              <p className="px-2.5 py-9 text-center text-muted-foreground text-sm">
                {pending ? t('searchInProgress') : t('searchNoResults', { query: typed })}
              </p>
            ) : null}
          </>
        ) : (
          <>
            {recent.length ? (
              <CommandGroup>
                <GroupHeading>{t('recentSearches')}</GroupHeading>
                {recent.map((item) => (
                  <PaletteItem
                    key={item}
                    value={recentValue(item)}
                    onSelect={() => changeQuery(item)}
                    icon={<History />}
                    title={item}
                    actionLabel={actionLabel}
                  />
                ))}
              </CommandGroup>
            ) : null}
            {pages.length ? (
              <CommandGroup>
                <GroupHeading>{t('jumpTo')}</GroupHeading>
                {pages.map((page) => (
                  <PageItem
                    key={page.to}
                    page={page}
                    actionLabel={actionLabel}
                    onOpen={() => openAndRemember(() => navigate(page.to))}
                  />
                ))}
              </CommandGroup>
            ) : null}
          </>
        )}
      </CommandList>

      <div className="hidden items-center gap-4 border-t bg-muted/40 px-4 py-2.5 text-muted-foreground text-xs sm:flex">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd>
          {t('searchHintSelect')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd>
          {actionLabel}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>tab</Kbd>
          {t('searchHintScope')}
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Kbd>{shortcutLabel()}</Kbd>
          {t('searchHintAnywhere')}
        </span>
      </div>
    </Command>
  )
}

function GroupHeading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center px-2.5 pt-3 pb-1.5 font-semibold text-muted-foreground text-xs">
      {children}
      {action}
    </div>
  )
}

function PageItem({ page, actionLabel, onOpen }: { page: NavigationItem; actionLabel: string; onOpen: () => void }) {
  const { t } = useTranslation()
  const Icon = page.icon
  return (
    <PaletteItem
      value={pageValue(page)}
      onSelect={onOpen}
      icon={<Icon />}
      title={t(page.labelKey)}
      actionLabel={actionLabel}
    />
  )
}

function ResultItem({
  row,
  actionLabel,
  onOpen,
  onGet,
}: {
  row: ResultRow
  actionLabel: string
  onOpen: () => void
  onGet?: (item: PickedItem) => void
}) {
  const { t } = useTranslation()
  return (
    <PaletteItem
      value={row.key}
      actionLabel={actionLabel}
      onSelect={onOpen}
      icon={
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 overflow-hidden bg-ground-raise ring-1 ring-ink/5',
            row.shape === 'poster' && 'h-[60px] w-10 rounded-md',
            row.shape === 'square' && 'size-10 rounded-md',
            row.shape === 'round' && 'size-11 rounded-full',
          )}
        >
          {/* Some image hosts, such as 晋江's, refuse an image asked for from another site's page. */}
          {row.imageUrl ? (
            <img src={row.imageUrl} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
          ) : null}
        </span>
      }
      title={row.title}
      meta={row.meta}
      state={
        row.get && onGet ? (
          <button
            type="button"
            aria-label={t('musicGetSong', { title: row.get.title })}
            onClick={(event) => {
              event.stopPropagation()
              if (row.get) onGet(row.get)
            }}
            className="shrink-0 rounded-full border border-line px-2.5 py-0.5 font-semibold text-[12px] text-ink-2 hover:bg-glass hover:text-ink"
          >
            {t('titleGet')}
          </button>
        ) : row.attributionUrl ? (
          <NovelAttribution href={row.attributionUrl} />
        ) : row.held === undefined ? undefined : (
          <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-[12px] text-ink-2">
            <i aria-hidden="true" className={cn('size-1.5 rounded-full', row.held ? 'bg-ready' : 'bg-ink-3')} />
            {row.held ? t('searchInLibrary') : t('searchNotInLibrary')}
          </span>
        )
      }
    />
  )
}

function PaletteItem({
  value,
  onSelect,
  icon,
  title,
  meta,
  state,
  actionLabel,
}: {
  value: string
  onSelect: () => void
  icon: ReactNode
  title: string
  meta?: string
  /** A status on the right, in place of the Enter hint. */
  state?: ReactNode
  actionLabel: string
}) {
  return (
    <CommandItem value={value} onSelect={onSelect} className="gap-3.5 rounded-[10px]! px-3 py-2">
      {meta === undefined ? (
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-muted-foreground">
          {icon}
        </span>
      ) : (
        icon
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-[15px]">{title}</span>
        {meta ? <span className="mt-0.5 block truncate text-[13px] text-ink-3">{meta}</span> : null}
      </span>
      {state ?? (
        <CommandShortcut className="tracking-normal opacity-0 group-data-selected/command-item:opacity-100">
          ↵ {actionLabel}
        </CommandShortcut>
      )}
    </CommandItem>
  )
}

type Translate = (key: string) => string
type Navigate = ReturnType<typeof useNavigate>

function mediaRow(
  item: MediaSearchItem,
  t: Translate,
  navigate: Navigate,
  availability?: Map<string, TitleAvailability>,
): ResultRow {
  const path = item.kind === 'movie' ? `/movies/${item.id}` : `/series/${item.id}`
  const mediaKey = buildTmdbMediaKey(item.kind, item.id)
  return {
    key: `media:${item.kind}:${item.id}`,
    title: item.title,
    meta: joinMeta(t(item.kind === 'movie' ? 'movie' : 'tv'), item.releaseYear),
    imageUrl: item.posterUrl,
    shape: 'poster',
    held: availability ? availability.get(mediaKey)?.state === 'available' : undefined,
    item: { mediaKey, kind: item.kind, title: item.title },
    open: () => navigate(path, { state: { media: item } }),
  }
}

function personRow(item: PersonSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `people:${item.id}`,
    title: item.name,
    meta: joinMeta(departmentLabel(item.knownForDepartment, t), item.knownFor.slice(0, 2).join(' / ')),
    imageUrl: item.portraitUrl,
    shape: 'round',
    item: null,
    open: () => navigate(`/people/${item.id}`),
  }
}

function musicRow(item: MusicAlbumSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `music:${item.mediaKey}`,
    title: item.title,
    meta: joinMeta(t('music'), item.artist, item.releaseYear),
    imageUrl: item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl,
    shape: 'square',
    item: { mediaKey: item.mediaKey, kind: 'music', title: item.title },
    open: () => navigate(albumPath(item.releaseGroupMbid)),
  }
}

function artistRow(item: MusicArtistSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `artists:${item.mediaKey}`,
    title: item.name,
    meta: joinMeta(t('musicArtist'), item.disambiguation ?? item.type, item.country),
    imageUrl: item.photoUrl,
    shape: 'round',
    item: null,
    open: () => navigate(artistPath(item.mediaKey)),
  }
}

function songRow(item: MusicSongSearchItem, navigate: Navigate): ResultRow {
  const picked: PickedItem = { mediaKey: item.mediaKey, kind: 'music', title: item.title }
  return {
    key: `songs:${item.mediaKey}`,
    title: item.title,
    meta: joinMeta(item.artists.join(', '), item.album?.title),
    imageUrl: item.coverUrl,
    shape: 'square',
    item: picked,
    get: picked,
    open: () => navigate(songPath(item.mediaKey) ?? '/music'),
  }
}

function bookRow(item: BookSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `books:${item.mediaKey}`,
    title: item.title,
    meta: joinMeta(t('books'), item.authors[0], item.firstPublishYear ? String(item.firstPublishYear) : null),
    imageUrl: item.coverUrl,
    shape: 'poster',
    item: { mediaKey: item.mediaKey, kind: 'book', title: item.title },
    open: () => navigate(bookPath(item.mediaKey)),
  }
}

function novelRow(item: NovelSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `novels:${item.mediaKey}`,
    attributionUrl: item.attributionUrl,
    title: item.title,
    meta: joinMeta(t(`novelPlatform.${item.platform}`), item.author),
    imageUrl: item.coverUrl,
    shape: 'poster',
    item: null,
    open: () => navigate(novelPath(item.mediaKey)),
  }
}

function pageValue(page: NavigationItem) {
  return `page:${page.to}`
}

function recentValue(query: string) {
  return `recent:${query}`
}

function joinMeta(...parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(' · ')
}

function useDelayedValue(value: string, delayMs: number) {
  const [delayed, setDelayed] = useState(value)
  useEffect(() => {
    if (!value) {
      setDelayed('')
      return
    }
    const timer = window.setTimeout(() => setDelayed(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return delayed
}
