import { Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { NovelPoster, NovelsHeader, novelsTabPaths, SavedNovelPoster } from '@/components/novels/novels-chrome'
import { EmptyList, FilterBar, PosterGrid, PosterGridSkeleton } from '@/components/title/films-chrome'
import { useLibrary } from '@/contexts/library'
import { useNovelSearch } from '@/hooks/use-novel-queries'

/** Novels → Search: one query over every platform AirMeta serves (`?q=`). */
export function NovelsSearchPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const [draft, setDraft] = useState(query)
  const search = useNovelSearch(query)
  const items = search.data ?? []

  function submit(event: FormEvent) {
    event.preventDefault()
    const next = draft.trim()
    setParams(next ? { q: next } : {}, { replace: true })
  }

  return (
    <>
      <NovelsHeader tab="search" />
      <FilterBar count={search.data ? t('novelCount', { count: items.length }) : null}>
        <form onSubmit={submit} className="w-full max-w-[520px]">
          <label className="flex h-11 items-center gap-2.5 rounded-xl bg-glass px-3.5 text-ink-3 focus-within:outline-2 focus-within:outline-brand">
            <Search className="size-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" />
            <input
              type="search"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t('novelSearchPlaceholder')}
              aria-label={t('novelSearchPlaceholder')}
              className="h-full min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
            />
          </label>
        </form>
      </FilterBar>
      {!query ? <EmptyList>{t('novelSearchHint')}</EmptyList> : null}
      {query && search.isPending ? <PosterGridSkeleton /> : null}
      {search.error ? <EmptyList>{t('novelSearchFailed')}</EmptyList> : null}
      {search.data && items.length === 0 ? <EmptyList>{t('novelSearchEmpty', { query })}</EmptyList> : null}
      {items.length > 0 ? (
        <PosterGrid label={t('musicSearchResults', { query })}>
          {items.map((item) => (
            <NovelPoster key={item.mediaKey} novel={item} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

/** Novels → Saved: the novels the member saved. */
export function NovelsSavedPage() {
  const { t } = useTranslation()
  const { items, loading } = useLibrary()
  const saved = items.filter((item) => item.kind === 'novel' && item.savedAt)
  return (
    <>
      <NovelsHeader tab="saved" />
      <FilterBar count={loading ? null : t('novelCount', { count: saved.length })}>{null}</FilterBar>
      {loading ? <PosterGridSkeleton /> : null}
      {!loading && saved.length === 0 ? (
        <EmptyList
          action={
            <Link to={novelsTabPaths.search} className="font-semibold text-[14px] text-ink underline">
              {t('novelSavedEmptyAction')}
            </Link>
          }
        >
          {t('novelSavedEmpty')}
        </EmptyList>
      ) : null}
      {saved.length > 0 ? (
        <PosterGrid label={t('filmsTabSaved')}>
          {saved.map((item) => (
            <SavedNovelPoster key={item.mediaKey} mediaKey={item.mediaKey} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}
