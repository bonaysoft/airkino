import { NOVEL_CHART_IDS, type NovelChartId } from '@shared/novels'
import { Search } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { NovelPoster, NovelsHeader, novelsTabPaths, SavedNovelPoster } from '@/components/novels/novels-chrome'
import { EmptyList, FilterBar, PosterGrid, PosterGridSkeleton } from '@/components/title/films-chrome'
import { Rail } from '@/components/title/poster'
import { useLibrary } from '@/contexts/library'
import { useNovelCharts, useNovelSearch } from '@/hooks/use-novel-queries'

export function LegacyNovelsAddress() {
  const { search, hash } = useLocation()
  return <Navigate to={{ pathname: novelsTabPaths.discover, search, hash }} replace />
}

export function NovelsDiscoverPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const chart = NOVEL_CHART_IDS.find((id) => id === params.get('chart')) ?? null
  const search = useNovelSearch(query)
  const items = search.data ?? []

  return (
    <>
      <NovelsHeader tab="discover" />
      <FilterBar count={query && search.data ? t('novelCount', { count: items.length }) : null}>
        <NovelSearchForm key={query} query={query} onSubmit={(next) => setParams(next ? { q: next } : {})} />
      </FilterBar>
      {!query ? <NovelCharts chart={chart} /> : null}
      {query && search.isPending ? <PosterGridSkeleton /> : null}
      {search.error ? <EmptyList>{t('novelSearchFailed')}</EmptyList> : null}
      {search.data && items.length === 0 ? <EmptyList>{t('novelSearchEmpty', { query })}</EmptyList> : null}
      {query && items.length > 0 ? (
        <PosterGrid label={t('musicSearchResults', { query })}>
          {items.map((item) => (
            <NovelPoster key={item.mediaKey} novel={item} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

function NovelSearchForm({ query, onSubmit }: { query: string; onSubmit: (value: string) => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(query)

  function submit(event: FormEvent) {
    event.preventDefault()
    onSubmit(draft.trim())
  }

  return (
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
  )
}

function NovelCharts({ chart }: { chart: NovelChartId | null }) {
  const { t } = useTranslation()
  const ids = chart ? [chart] : NOVEL_CHART_IDS
  const results = useNovelCharts(ids)

  if (chart) {
    const result = results[0]
    const title = t(`novelCharts.${chart}`)
    return (
      <>
        <FilterBar count={result.data ? t('novelCount', { count: result.data.length }) : null}>
          <Link to={novelsTabPaths.discover} className="font-semibold text-sm text-ink-2 hover:text-ink">
            {t('novelAllCharts')}
          </Link>
          <h2 className="font-semibold text-ink">{title}</h2>
        </FilterBar>
        {result.isPending ? <PosterGridSkeleton /> : null}
        {result.isError ? <EmptyList>{t('novelChartsFailed')}</EmptyList> : null}
        {result.data?.length === 0 ? <EmptyList>{t('novelChartsEmpty')}</EmptyList> : null}
        {result.data?.length ? (
          <PosterGrid label={title}>
            {result.data.map((item) => (
              <NovelPoster key={item.mediaKey} novel={item} />
            ))}
          </PosterGrid>
        ) : null}
      </>
    )
  }

  const hasItems = results.some((result) => result.data?.length)
  if (!hasItems && results.some((result) => result.isPending)) return <PosterGridSkeleton />
  if (!hasItems) {
    return (
      <EmptyList>{t(results.some((result) => result.isError) ? 'novelChartsFailed' : 'novelChartsEmpty')}</EmptyList>
    )
  }

  return (
    <div className="pb-14">
      {ids.map((id, index) => {
        const items = results[index].data
        if (!items?.length) return null
        return (
          <Rail
            key={id}
            title={t(`novelCharts.${id}`)}
            action={
              <Link
                to={`${novelsTabPaths.discover}?chart=${id}`}
                aria-label={t('novelViewChart', { chart: t(`novelCharts.${id}`) })}
                className="font-semibold text-sm text-ink-2 hover:text-ink"
              >
                {t('filmsAll')}
              </Link>
            }
          >
            {items.slice(0, 12).map((item) => (
              <div key={item.mediaKey} className="w-[132px] flex-none sm:w-[156px]">
                <NovelPoster novel={item} />
              </div>
            ))}
          </Rail>
        )
      })}
    </div>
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
            <Link to={novelsTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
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
