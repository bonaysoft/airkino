import { NOVEL_CHART_IDS, type NovelChartId, novelPath } from '@shared/novels'
import type { LibraryStateItem } from '@shared/types'
import { NOVEL_PLATFORMS, type NovelFollow, type NovelSearchItem } from '@shared/types'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { BookPoster } from '@/components/books/books-chrome'
import {
  NovelPoster,
  NovelsHeader,
  novelsTabPaths,
  platformName,
  SavedNovelPoster,
} from '@/components/novels/novels-chrome'
import {
  ClearFilters,
  EmptyList,
  FilterBar,
  FilterMenu,
  PosterGrid,
  PosterGridSkeleton,
  Segments,
} from '@/components/title/films-chrome'
import { Rail } from '@/components/title/poster'
import { useLibrary } from '@/contexts/library'
import { useAppRuntimeConfig } from '@/hooks/use-admin-queries'
import {
  useNovelCatalogue,
  useNovelCharts,
  useNovelFollows,
  useNovelFollowToggle,
  useNovelGenres,
  useNovelSearch,
  useNovelsEnabled,
} from '@/hooks/use-novel-queries'

export function LegacyNovelsAddress() {
  const { search, hash } = useLocation()
  return <Navigate to={{ pathname: novelsTabPaths.discover, search, hash }} replace />
}

export function NovelsAccess({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const config = useAppRuntimeConfig()
  if (config.isPending) return null
  return config.data?.novelsEnabled ? children : <EmptyList>{t('novelCatalogueUnavailable')}</EmptyList>
}

const ALL_PLATFORMS = ['all', ...NOVEL_PLATFORMS] as const

export function NovelsDiscoverPage() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  const query = params.get('q')?.trim() ?? ''
  const platform = ALL_PLATFORMS.find((value) => value === params.get('platform')) ?? 'all'
  const tag = params.get('tag') ?? ''
  const platformCharts =
    platform === 'all' ? NOVEL_CHART_IDS : NOVEL_CHART_IDS.filter((id) => id.startsWith(`${platform}-`))
  const chart = query ? undefined : platformCharts.find((id) => id === params.get('chart'))
  const genre = params.get('genre')?.trim().slice(0, 100) ?? ''
  const status = (['serializing', 'finished'] as const).find((value) => value === params.get('status'))
  const pageParam = Number(params.get('page'))
  const page = Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1
  const cataloguePlatform = !query && !chart && platform !== 'all' ? platform : null
  const genres = useNovelGenres(cataloguePlatform)
  const wantsCatalogue = Boolean(cataloguePlatform && params.get('view') === 'catalogue')
  const checkingCatalogue = wantsCatalogue && genres.isPending
  const browsing = wantsCatalogue && genres.data?.available === true
  const catalogue = useNovelCatalogue(
    { platform: cataloguePlatform ?? 'qidian', genre: genre || undefined, status, page },
    browsing,
  )
  const ids = query || wantsCatalogue ? [] : chart ? [chart] : platformCharts
  const charts = useNovelCharts(ids)
  const search = useNovelSearch(query)
  const searchItems = (search.data ?? []).filter((item) => platform === 'all' || item.platform === platform)
  const lists = browsing
    ? [catalogue.data?.items ?? []]
    : query
      ? [searchItems]
      : charts.map((result) => result.data ?? [])
  const tags = [...new Set(lists.flatMap((items) => items.flatMap((item) => item.tags)))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  )
  const filtered = tag && !browsing ? lists.map((items) => items.filter((item) => item.tags.includes(tag))) : lists
  const grid = Boolean(query || chart || browsing)
  const heading = chart
    ? t(`novelCharts.${chart}`)
    : browsing
      ? t('filmsTabDiscover')
      : t('musicSearchResults', { query })
  const pending =
    checkingCatalogue ||
    (browsing ? catalogue.isPending : query ? search.isPending : charts.some((result) => result.isPending))
  const failed = wantsCatalogue
    ? !browsing || catalogue.isError
    : query
      ? search.isError
      : charts.some((result) => result.isError)
  const hasItems = filtered.some((items) => items.length > 0)

  function withParams(changes: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    return next
  }

  function linkTo(changes: Record<string, string>) {
    const next = withParams(changes).toString()
    return next ? `${novelsTabPaths.discover}?${next}` : novelsTabPaths.discover
  }

  return (
    <>
      <NovelsHeader tab="discover" />
      <FilterBar
        count={grid && !pending && (!failed || hasItems) ? t('novelCount', { count: filtered[0].length }) : null}
      >
        <Segments
          label={t('source')}
          value={platform}
          options={ALL_PLATFORMS.map((value) => ({
            value,
            label: value === 'all' ? t('filmsKindAll') : platformName(value, t),
          }))}
          onChange={(value) => {
            if (value === platform) return
            const compatibleChart = chart && (value === 'all' || chart.startsWith(`${value}-`))
            setParams(
              withParams({
                platform: value === 'all' ? '' : value,
                view: value === 'all' ? '' : (params.get('view') ?? ''),
                chart: compatibleChart ? chart : '',
                genre: '',
                status: '',
                page: '',
              }),
              { replace: true },
            )
          }}
        />
        {cataloguePlatform && (wantsCatalogue || genres.data?.available) ? (
          <Segments
            label={t('novelBrowseMode')}
            value={wantsCatalogue ? 'catalogue' : 'charts'}
            options={[
              { value: 'charts', label: t('novelChartsView') },
              { value: 'catalogue', label: t('novelCatalogueView') },
            ]}
            onChange={(value) =>
              setParams(
                withParams({
                  view: value === 'catalogue' ? 'catalogue' : '',
                  ...(value === 'charts' ? { genre: '', status: '', page: '' } : {}),
                }),
                { replace: true },
              )
            }
          />
        ) : null}
        {browsing ? (
          <>
            <FilterMenu
              label={t('filmsGenre')}
              value={genre}
              anyLabel={t('all')}
              options={(genres.data?.items ?? []).map((item) => ({
                value: item.zh,
                label: i18n.language.startsWith('en') ? item.en || item.zh : item.zh,
              }))}
              onChange={(value) => setParams(withParams({ genre: value, page: '' }), { replace: true })}
            />
            <FilterMenu
              label={t('novelStatusFilter')}
              value={status ?? ''}
              anyLabel={t('all')}
              options={(['serializing', 'finished'] as const).map((value) => ({
                value,
                label: t(`novelStatus.${value}`),
              }))}
              onChange={(value) => setParams(withParams({ status: value, page: '' }), { replace: true })}
            />
          </>
        ) : null}
        {!browsing && (tags.length > 0 || tag) ? (
          <FilterMenu
            label={t('novelTagFilter')}
            value={tag}
            anyLabel={t('all')}
            options={(tag && !tags.includes(tag) ? [tag, ...tags] : tags).map((value) => ({ value, label: value }))}
            onChange={(value) => setParams(withParams({ tag: value }), { replace: true })}
          />
        ) : null}
        {(browsing ? genre || status : tag) ? (
          <ClearFilters
            to={linkTo(browsing ? { genre: '', status: '', page: '' } : { tag: '' })}
            label={t('filmsClearFilters')}
          />
        ) : null}
        {query ? <ClearFilters to={linkTo({ q: '', chart: '', tag: '' })} label={heading} /> : null}
        {chart ? (
          <>
            <Link to={linkTo({ chart: '' })} className="font-semibold text-sm text-ink-2 hover:text-ink">
              {t('novelAllCharts')}
            </Link>
            <h2 className="font-semibold text-ink">{heading}</h2>
          </>
        ) : null}
      </FilterBar>
      {!hasItems && pending ? <PosterGridSkeleton /> : null}
      {!hasItems && !pending ? (
        <EmptyList>
          {failed
            ? t(query ? 'novelSearchFailed' : wantsCatalogue ? 'bookDiscoverFailed' : 'novelChartsFailed')
            : tag || browsing || (query && platform !== 'all')
              ? t('novelFilterEmpty')
              : query
                ? t('novelSearchEmpty', { query })
                : t('novelChartsEmpty')}
        </EmptyList>
      ) : null}
      {hasItems && grid ? (
        <PosterGrid label={heading}>
          {filtered[0].map((item) => (
            <NovelPoster key={item.mediaKey} novel={item} />
          ))}
        </PosterGrid>
      ) : null}
      {hasItems && !grid ? (
        <NovelChartRails ids={ids} lists={filtered} chartLink={(id) => linkTo({ chart: id })} />
      ) : null}
      {browsing && catalogue.data && (page > 1 || catalogue.data.totalPages > 1) ? (
        <nav aria-label={t('novelCataloguePages')} className="flex justify-center gap-4 pb-10 text-sm font-semibold">
          {page > 1 ? (
            <Link to={linkTo({ page: page > 2 ? String(page - 1) : '' })}>{t('novelPreviousPage')}</Link>
          ) : null}
          <span aria-current="page">{page}</span>
          {page < catalogue.data.totalPages ? (
            <Link to={linkTo({ page: String(page + 1) })}>{t('novelNextPage')}</Link>
          ) : null}
        </nav>
      ) : null}
    </>
  )
}

function NovelChartRails({
  ids,
  lists,
  chartLink,
}: {
  ids: readonly NovelChartId[]
  lists: NovelSearchItem[][]
  chartLink: (id: NovelChartId) => string
}) {
  const { t } = useTranslation()
  return (
    <div className="pb-14">
      {ids.map((id, index) => {
        const items = lists[index]
        if (!items.length) return null
        const title = t(`novelCharts.${id}`)
        return (
          <Rail
            key={id}
            title={title}
            action={
              <Link
                to={chartLink(id)}
                aria-label={t('novelViewChart', { chart: title })}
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

type SavedView = 'saved' | 'following'

/**
 * Novels → Saved: the novels the member saved, and (`?view=following`) the ones they follow, with
 * the chapters that appeared since they last opened each.
 */
export function NovelsSavedPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const novelsEnabled = useNovelsEnabled()
  const view: SavedView = novelsEnabled && params.get('view') === 'following' ? 'following' : 'saved'
  const { items, loading } = useLibrary()
  const follows = useNovelFollows(view === 'following')
  const saved = items.filter((item) => item.kind === 'novel' && item.savedAt)
  const count = view === 'saved' ? (loading ? null : saved.length) : (follows.data?.length ?? null)
  return (
    <>
      <NovelsHeader tab="saved" discover={novelsEnabled} />
      <FilterBar count={count === null ? null : t('novelCount', { count })}>
        {novelsEnabled ? (
          <Segments<SavedView>
            label={t('filmsTabSaved')}
            value={view}
            options={[
              { value: 'saved', label: t('novelSavedView') },
              { value: 'following', label: t('novelFollowingView'), count: follows.data?.length },
            ]}
            onChange={(next) => setParams(next === 'following' ? { view: next } : {}, { replace: true })}
          />
        ) : null}
      </FilterBar>
      {view === 'following' ? <FollowingNovels follows={follows} /> : <SavedNovels saved={saved} loading={loading} />}
    </>
  )
}

function SavedNovels({ saved, loading }: { saved: LibraryStateItem[]; loading: boolean }) {
  const { t } = useTranslation()
  return (
    <>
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
            <SavedNovelPoster key={item.mediaKey} item={item} />
          ))}
        </PosterGrid>
      ) : null}
    </>
  )
}

function FollowingNovels({ follows }: { follows: ReturnType<typeof useNovelFollows> }) {
  const { t } = useTranslation()
  if (follows.isPending) return <PosterGridSkeleton />
  if (follows.error) return <EmptyList>{t('novelFollowsFailed')}</EmptyList>
  if (follows.data.length === 0) {
    return (
      <EmptyList
        action={
          <Link to={novelsTabPaths.discover} className="font-semibold text-[14px] text-ink underline">
            {t('novelSavedEmptyAction')}
          </Link>
        }
      >
        {t('novelFollowingEmpty')}
      </EmptyList>
    )
  }
  return (
    <PosterGrid label={t('novelFollowsLabel')}>
      {follows.data.map((follow) => (
        <FollowedNovel key={follow.mediaKey} follow={follow} />
      ))}
    </PosterGrid>
  )
}

/** A followed novel: its poster, its new chapters (or that it ended), and a way to stop. */
function FollowedNovel({ follow }: { follow: NovelFollow }) {
  const { t } = useTranslation()
  const toggle = useNovelFollowToggle()
  const ended = follow.endedAt !== null
  const news = ended
    ? t('novelFollowEnded')
    : follow.newChapters > 0
      ? t('novelNewChapters', { count: follow.newChapters })
      : t('novelNoNewChapters')
  return (
    <article aria-label={follow.title} className="min-w-0">
      <BookPoster
        to={novelPath(follow.mediaKey)}
        mediaKey={follow.mediaKey}
        kind="novel"
        title={follow.title}
        author={follow.author || null}
        coverUrl={follow.coverUrl}
        sub={[platformName(follow.platform, t), news].join(' · ')}
      />
      <button
        type="button"
        disabled={toggle.isPending}
        onClick={() =>
          toggle.mutate(
            { mediaKey: follow.mediaKey, follow: false },
            {
              onSuccess: () => toast.success(t('novelUnfollowed', { title: follow.title })),
              onError: (error) => toast.error(error instanceof Error ? error.message : t('novelFollowFailed')),
            },
          )
        }
        className="mt-1.5 font-semibold text-[13px] text-ink-2 underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
      >
        {ended ? t('novelRemoveEnded') : t('novelUnfollow')}
      </button>
    </article>
  )
}
