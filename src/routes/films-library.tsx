import {
  LIBRARY_TITLE_KINDS,
  LIBRARY_TITLE_SORTS,
  type LibraryTitle,
  type LibraryTitleKind,
  type LibraryTitleSort,
} from '@shared/types/library'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useSearchParams } from 'react-router'
import { CollectionCard } from '@/components/collections/collection-card'
import {
  EmptyList,
  FilmsHeader,
  FilterBar,
  FilterMenu,
  filmsTabPaths,
  GridPoster,
  MissingTitlePoster,
  PosterGrid,
  PosterGridSkeleton,
  Segments,
} from '@/components/title/films-chrome'
import { useCollections } from '@/hooks/use-collection-queries'
import { useLibraryTitles } from '@/hooks/use-media-queries'
import { getTmdbLanguage } from '@/i18n'

/** The library's Collections view, chosen like a kind. */
const COLLECTIONS_VIEW = 'collections'

/**
 * Films & Series → Library (library.html): every film and series the drive holds, filtered by
 * kind and genre. Filters live in the URL.
 */
export function FilmsLibraryPage() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  // Collections are a view of the library beside the kinds (library.html?kind=col).
  const showCollections = params.get('kind') === COLLECTIONS_VIEW
  const kind = pick(params.get('kind'), LIBRARY_TITLE_KINDS, 'all')
  const sort = pick(params.get('sort'), LIBRARY_TITLE_SORTS, 'added')
  const genre = params.get('genre') ?? ''
  const titles = useLibraryTitles(
    { kind, sort, genre: genre || undefined, language: getTmdbLanguage(i18n.language) },
    !showCollections,
  )
  const collections = useCollections(showCollections)
  const items = titles.data?.items ?? []

  function update(key: string, value: string, fallback: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== fallback) next.set(key, value)
        else next.delete(key)
        // A genre belongs to the kind it was chosen under.
        if (key === 'kind') next.delete('genre')
        return next
      },
      { replace: true },
    )
  }

  const kindOptions: Array<{ value: LibraryTitleKind | typeof COLLECTIONS_VIEW; label: string }> = [
    { value: 'all', label: t('filmsKindAll') },
    { value: 'movie', label: t('filmsKindMovie') },
    { value: 'tv', label: t('filmsKindTv') },
    { value: 'anime', label: t('filmsKindAnime') },
    { value: COLLECTIONS_VIEW, label: t('filmsKindCollections') },
  ]
  const sortOptions: Array<{ value: LibraryTitleSort; label: string }> = [
    { value: 'added', label: t('filmsSortAdded') },
    { value: 'rating', label: t('filmsSortRating') },
    { value: 'title', label: t('filmsSortTitle') },
  ]
  const genres = titles.data?.genres ?? []

  const kindSegments = (
    <Segments
      label={t('type')}
      value={showCollections ? COLLECTIONS_VIEW : kind}
      options={kindOptions}
      onChange={(value) => update('kind', value, 'all')}
    />
  )

  if (showCollections) {
    const list = collections.data?.items ?? []
    return (
      <>
        <FilmsHeader tab="library" />
        <FilterBar count={collections.data ? t('collectionsCount', { count: list.length }) : null}>
          {kindSegments}
        </FilterBar>
        {collections.isPending ? <PosterGridSkeleton /> : null}
        {collections.error ? <EmptyList>{t('collectionsFailed')}</EmptyList> : null}
        {collections.data && list.length === 0 ? <EmptyList>{t('collectionsEmpty')}</EmptyList> : null}
        {list.length > 0 ? (
          <PosterGrid label={t('filmsKindCollections')}>
            {list.map((collection) => (
              <CollectionCard key={collection.id} collection={collection} />
            ))}
          </PosterGrid>
        ) : null}
      </>
    )
  }

  if (kind === 'all' && !genre && !titles.isPlaceholderData && titles.data && items.length === 0) {
    return <Navigate to={filmsTabPaths.discover} replace />
  }

  return (
    <>
      <FilmsHeader tab="library" />
      <FilterBar count={titles.data ? t('filmsCount', { count: items.length }) : null}>
        {kindSegments}
        <FilterMenu
          label={t('filmsGenre')}
          anyLabel={t('all')}
          value={genres.includes(genre) ? genre : ''}
          options={genres.map((name) => ({ value: name, label: name }))}
          onChange={(value) => update('genre', value, '')}
          className="max-sm:hidden"
        />
        <FilterMenu
          label={t('sort')}
          value={sort}
          options={sortOptions}
          onChange={(value) => update('sort', value, 'added')}
        />
      </FilterBar>
      {titles.isLoading ? <PosterGridSkeleton /> : null}
      {titles.error ? <EmptyList>{t('filmsLibraryFailed')}</EmptyList> : null}
      {titles.data && items.length === 0 ? (
        <EmptyList
          action={
            <Link to={filmsTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
              {t('filmsLibraryEmptyAction')}
            </Link>
          }
        >
          {t('filmsLibraryNoMatch')}
        </EmptyList>
      ) : null}
      {items.length > 0 ? (
        <PosterGrid label={t('filmsTabLibrary')}>
          {items.map((item) => (
            <LibraryTitlePoster key={item.mediaKey} title={item} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

function LibraryTitlePoster({ title }: { title: LibraryTitle }) {
  // The built-in catalog catches up in the background; until then TMDB names the title.
  if (!title.media) return <MissingTitlePoster kind={title.kind} id={title.id} />
  return <GridPoster item={title.media} />
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
