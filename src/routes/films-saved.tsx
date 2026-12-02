import type { LibraryStateItem } from '@shared/types'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import {
  EmptyList,
  FilmsHeader,
  FilterBar,
  FilterMenu,
  FilterToggle,
  filmsTabPaths,
  PosterGrid,
  PosterGridSkeleton,
  Segments,
  TitlePosterById,
} from '@/components/title/films-chrome'
import { useLibrary } from '@/contexts/library'
import { useTitlesAvailability } from '@/hooks/use-availability-queries'

type SavedMark = 'want' | 'seen'
type SavedSort = 'recent' | 'oldest'

/**
 * Films & Series → Saved (saved.html): the member's own marks, want to watch and watched
 * (watched implies saved, so a watched title is listed only under watched).
 */
export function FilmsSavedPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const { items: states, loading } = useLibrary()
  const mark: SavedMark = params.get('m') === 'seen' ? 'seen' : 'want'
  const sort: SavedSort = params.get('sort') === 'oldest' ? 'oldest' : 'recent'
  const onlyInLibrary = params.get('in') === '1'

  const films = states.filter((item) => (item.kind === 'movie' || item.kind === 'tv') && item.id !== null)
  const want = films.filter((item) => item.savedAt && !item.watchedAt)
  const seen = films.filter((item) => item.watchedAt)
  const marked = mark === 'want' ? want : seen
  const availability = useTitlesAvailability(
    marked.map((item) => item.mediaKey),
    { enabled: onlyInLibrary },
  )
  const visible = marked
    .filter((item) => !onlyInLibrary || availability.data?.get(item.mediaKey)?.state === 'available')
    .sort((a, b) => {
      const order = markedAt(b, mark).localeCompare(markedAt(a, mark))
      return sort === 'oldest' ? -order : order
    })

  function update(key: string, value: string | null) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  const pending = loading || (onlyInLibrary && availability.isLoading)

  return (
    <>
      <FilmsHeader tab="saved" />
      <FilterBar>
        <Segments
          label={t('filmsSavedMark')}
          value={mark}
          options={[
            { value: 'want', label: t('saveMarkWant'), count: want.length },
            { value: 'seen', label: t('saveMarkWatched'), count: seen.length },
          ]}
          onChange={(value) => update('m', value === 'want' ? null : value)}
        />
        <FilterToggle
          label={t('filmsOnlyInLibrary')}
          pressed={onlyInLibrary}
          onChange={(pressed) => update('in', pressed ? '1' : null)}
        />
        <FilterMenu
          label={t('sort')}
          value={sort}
          options={[
            { value: 'recent', label: mark === 'want' ? t('filmsSortRecentlySaved') : t('filmsSortRecentlyWatched') },
            { value: 'oldest', label: mark === 'want' ? t('filmsSortFirstSaved') : t('filmsSortFirstWatched') },
          ]}
          onChange={(value) => update('sort', value === 'recent' ? null : value)}
        />
      </FilterBar>
      {pending ? <PosterGridSkeleton /> : null}
      {!pending && visible.length === 0 ? (
        <EmptyList
          action={
            <Link to={filmsTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('filmsSavedEmptyAction')}
            </Link>
          }
        >
          {onlyInLibrary && marked.length > 0
            ? t('filmsSavedNoneInLibrary')
            : mark === 'want'
              ? t('filmsSavedEmptyWant')
              : t('filmsSavedEmptySeen')}
        </EmptyList>
      ) : null}
      {!pending && visible.length > 0 ? (
        <PosterGrid label={mark === 'want' ? t('saveMarkWant') : t('saveMarkWatched')}>
          {visible.map((item) => (
            <TitlePosterById key={item.mediaKey} kind={item.kind === 'tv' ? 'tv' : 'movie'} id={item.id as number} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

/** When the title got the mark the list is about. */
function markedAt(item: LibraryStateItem, mark: SavedMark): string {
  return (mark === 'seen' ? item.watchedAt : item.savedAt) ?? item.updatedAt
}
