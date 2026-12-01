import { buildTmdbMediaKey } from '@shared/media-key'
import type { BookSearchItem, MediaSearchItem, MusicAlbumSearchItem, RequestKind } from '@shared/types'
import { Command as CommandPrimitive } from 'cmdk'
import { History, Search } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { type NavigationItem, visibleNavigationGroups } from '@/components/app-shell/navigation'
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
import { useGlobalSearch } from '@/hooks/use-global-search'
import { getTmdbLanguage } from '@/i18n'
import { readRecentSearches, rememberRecentSearch } from '@/lib/recent-searches'
import { cn } from '@/lib/utils'

type ResultGroup = 'media' | 'music' | 'books'
type Scope = 'all' | ResultGroup

const SCOPES: Scope[] = ['all', 'media', 'music', 'books']
const RESULT_GROUPS: ResultGroup[] = ['media', 'music', 'books']
const PREVIEW_LIMIT = 4
const QUERY_DELAY_MS = 250

interface ResultRow {
  key: string
  title: string
  meta: string
  imageUrl: string | null
  square: boolean
  item: PickedItem
  open: () => void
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

/** The ⌘K palette: one search over film & TV, music and books, plus page jumps. */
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
  const [recent, setRecent] = useState(readRecentSearches)
  const typed = value.trim()
  const query = useDelayedValue(typed, QUERY_DELAY_MS)
  // Results show only once they answer what is typed, so Enter never opens a stale row.
  const settled = query === typed
  const results = useGlobalSearch(query, getTmdbLanguage(i18n.language))
  const pages = pick ? [] : visibleNavigationGroups(isAdmin).flatMap((group) => group.items)
  const actionLabel = pick ? t('requestPickerSelect') : t('searchHintOpen')

  function openAndRemember(open: () => void) {
    if (typed) setRecent(rememberRecentSearch(typed))
    onClose()
    open()
  }

  function chooseRow(row: ResultRow) {
    openAndRemember(pick ? () => pick.onPick(row.item) : row.open)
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
    const step = event.shiftKey ? SCOPES.length - 1 : 1
    changeScope(SCOPES[(SCOPES.indexOf(scope) + step) % SCOPES.length])
  }

  const rows: Record<ResultGroup, ResultRow[]> = settled
    ? {
        media: results.media.items.map((item) => mediaRow(item, t, navigate)),
        music: results.music.items.map((item) => musicRow(item, t, navigate)),
        books: results.books.items.map((item) => bookRow(item, t, navigate)),
      }
    : { media: [], music: [], books: [] }
  const counts = {
    all: rows.media.length + rows.music.length + rows.books.length,
    media: rows.media.length,
    music: rows.music.length,
    books: rows.books.length,
  }
  const matchedPages =
    typed && scope === 'all'
      ? pages.filter((page) => t(page.labelKey).toLocaleLowerCase().includes(typed.toLocaleLowerCase()))
      : []
  const visibleGroups = RESULT_GROUPS.filter((group) => scope === 'all' || scope === group)
  const isPending = (option: Scope) =>
    !settled || (option === 'all' ? RESULT_GROUPS.some((group) => results[group].pending) : results[option].pending)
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
  const groupLabels: Record<ResultGroup, string> = { media: t('filmAndTv'), music: t('music'), books: t('books') }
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
        {SCOPES.map((option) => {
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

      <CommandList className="max-h-[min(440px,60vh)] px-2 pt-1.5 pb-2">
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
                      <ResultItem key={row.key} row={row} actionLabel={actionLabel} onOpen={() => chooseRow(row)} />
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

function ResultItem({ row, actionLabel, onOpen }: { row: ResultRow; actionLabel: string; onOpen: () => void }) {
  return (
    <PaletteItem
      value={row.key}
      actionLabel={actionLabel}
      onSelect={onOpen}
      icon={
        <span
          aria-hidden="true"
          className={cn(
            'w-8 shrink-0 rounded-[7px] bg-muted bg-center bg-cover ring-1 ring-foreground/5',
            row.square ? 'h-8' : 'h-[46px]',
          )}
          style={row.imageUrl ? { backgroundImage: `url("${row.imageUrl}")` } : undefined}
        />
      }
      title={row.title}
      meta={row.meta}
    />
  )
}

function PaletteItem({
  value,
  onSelect,
  icon,
  title,
  meta,
  actionLabel,
}: {
  value: string
  onSelect: () => void
  icon: ReactNode
  title: string
  meta?: string
  actionLabel: string
}) {
  return (
    <CommandItem value={value} onSelect={onSelect} className="gap-3 rounded-[11px]! px-2.5 py-[7px]">
      {meta === undefined ? (
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-muted-foreground">
          {icon}
        </span>
      ) : (
        icon
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">{title}</span>
        {meta ? <span className="block truncate text-muted-foreground text-xs">{meta}</span> : null}
      </span>
      <CommandShortcut className="tracking-normal opacity-0 group-data-selected/command-item:opacity-100">
        ↵ {actionLabel}
      </CommandShortcut>
    </CommandItem>
  )
}

type Translate = (key: string) => string
type Navigate = ReturnType<typeof useNavigate>

function mediaRow(item: MediaSearchItem, t: Translate, navigate: Navigate): ResultRow {
  const path = item.kind === 'movie' ? `/movies/${item.id}` : `/series/${item.id}`
  return {
    key: `media:${item.kind}:${item.id}`,
    title: item.title,
    meta: joinMeta(t(item.kind === 'movie' ? 'movie' : 'tv'), item.releaseYear),
    imageUrl: item.posterUrl,
    square: false,
    item: { mediaKey: buildTmdbMediaKey(item.kind, item.id), kind: item.kind, title: item.title },
    open: () => navigate(path, { state: { media: item } }),
  }
}

function musicRow(item: MusicAlbumSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `music:${item.mediaKey}`,
    title: item.title,
    meta: joinMeta(t('music'), item.artist, item.releaseYear),
    imageUrl: item.coverArt.frontThumbnailUrl ?? item.coverArt.frontUrl,
    square: true,
    item: { mediaKey: item.mediaKey, kind: 'music', title: item.title },
    open: () => navigate(`/music/${encodeURIComponent(item.mediaKey)}`),
  }
}

function bookRow(item: BookSearchItem, t: Translate, navigate: Navigate): ResultRow {
  return {
    key: `books:${item.mediaKey}`,
    title: item.title,
    meta: joinMeta(t('books'), item.authors[0], item.firstPublishYear ? String(item.firstPublishYear) : null),
    imageUrl: item.coverUrl,
    square: false,
    item: { mediaKey: item.mediaKey, kind: 'book', title: item.title },
    open: () => navigate(`/books/${encodeURIComponent(item.mediaKey)}`),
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
