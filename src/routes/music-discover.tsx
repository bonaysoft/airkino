import {
  MUSIC_CHART_COUNTRIES,
  MUSIC_CHART_GENRES,
  MUSIC_DISCOVER_RAIL_GENRES,
  SPOTIFY_CHART_COUNTRIES,
} from '@shared/music-charts'
import { sameMusicName } from '@shared/music-names'
import type { LibraryAlbum, MusicChartItem, MusicChartStanding } from '@shared/types'
import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { GenreTile } from '@/components/music/genre-tile'
import {
  AlbumCard,
  AlbumGrid,
  AlbumGridSkeleton,
  ArtistCard,
  MusicHeader,
  musicTabPaths,
} from '@/components/music/music-chrome'
import { albumPath, chartItemPath } from '@/components/music/music-format'
import { ClearFilters, EmptyList, FilterBar, FilterMenu, Segments } from '@/components/title/films-chrome'
import { Rail } from '@/components/title/poster'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useLibraryAlbums } from '@/hooks/use-music-queries'
import { useMusicChart } from '@/hooks/use-resource-queries'
import type { MusicChartId } from '@/lib/api'
import { usePlayAlbum } from '@/routes/music'

const DISCOVER_KINDS = ['all', 'albums', 'songs', 'artists'] as const
type DiscoverKind = (typeof DISCOVER_KINDS)[number]
type ChartKind = Exclude<DiscoverKind, 'all'>
const TOP_CHARTS: Record<ChartKind, MusicChartId> = {
  albums: 'albums-top',
  songs: 'songs-top',
  artists: 'artists-top',
}
const GENRE_KEYS = MUSIC_CHART_GENRES.map((genre) => genre.key)
const RAIL_SIZE = 20
const GRID_SIZE = 50
const CARD_WIDTH = 'w-[168px] flex-none snap-start'

/** Apple Music's country charts list albums and songs. */
const COUNTRY_CHARTS: Partial<Record<ChartKind, MusicChartId>> = {
  albums: 'albums-country',
  songs: 'songs-country',
}

const genreId = (key: string) => MUSIC_CHART_GENRES.find((genre) => genre.key === key)?.id ?? 0

const isSpotifyCountry = (code: string) =>
  SPOTIFY_CHART_COUNTRIES.includes(code as (typeof SPOTIFY_CHART_COUNTRIES)[number])

/**
 * The charted country of the browser's first language that names or implies one: `ja` is Japan,
 * `zh-TW` Taiwan, `zh-CN` and `zh` mainland China, `en` the United States.
 */
export function localChartCountry(languages: readonly string[]): string | null {
  for (const language of languages) {
    try {
      const region = new Intl.Locale(language).maximize().region?.toLowerCase()
      if (region && MUSIC_CHART_COUNTRIES.includes(region as (typeof MUSIC_CHART_COUNTRIES)[number])) return region
    } catch {
      // Not a language tag: try the next one.
    }
  }
  return null
}

/**
 * Music → Discover, laid out like Films & Series → Discover: Deezer's new releases and top albums,
 * songs and artists as rails, each genre's too; choosing a genre, or a country for Apple Music's
 * chart there, turns them into one grid. Every filter lives in the URL. An entry opens its
 * MusicBrainz match, the album the drive holds directly.
 */
export function MusicDiscoverPage() {
  const { t, i18n } = useTranslation()
  const [params, setParams] = useSearchParams()
  const kind = pick(params.get('kind'), DISCOVER_KINDS, 'all')
  const gridKind: ChartKind = kind === 'all' ? 'albums' : kind
  // Apple has no chart of artists; a country's chart has no genres.
  const region = COUNTRY_CHARTS[gridKind] ? pick(params.get('region'), [...MUSIC_CHART_COUNTRIES, ''] as const, '') : ''
  const genre = region ? '' : pick(params.get('genre'), [...GENRE_KEYS, ''] as const, '')
  const chart = pick(params.get('chart'), ['top', 'new', ''] as const, '')
  // New releases are albums of every genre and country.
  const fresh = chart === 'new' && !genre && !region && (kind === 'all' || kind === 'albums')
  const grid = Boolean(genre || chart || region)
  const regionName = new Intl.DisplayNames([i18n.language], { type: 'region' })

  function update(key: 'kind' | 'genre' | 'region', value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && !(key === 'kind' && value === 'all')) next.set(key, value)
        else next.delete(key)
        // A genre and a country do not combine, and either replaces the chart's own grid.
        if (key !== 'kind' && value) next.delete('chart')
        if (key === 'genre' && value) next.delete('region')
        if (key === 'region' && value) next.delete('genre')
        return next
      },
      { replace: true },
    )
  }

  const clearTo = kind === 'all' ? musicTabPaths.discover : `${musicTabPaths.discover}?kind=${kind}`
  const countryChart = region ? COUNTRY_CHARTS[gridKind] : undefined
  // Spotify's daily chart, from kworb.net, says how songs move; Apple's chart is there when it cannot be read.
  const spotify = countryChart === 'songs-country' && isSpotifyCountry(region)
  // The same read the grid makes, so the bar names the chart the grid shows, Apple's when Spotify's fails.
  const spotifyChart = useMusicChart('songs-spotify', { country: region, pageSize: GRID_SIZE }, { enabled: spotify })
  const source = !countryChart ? 'Deezer' : spotify && !spotifyChart.error ? 'Spotify' : 'Apple Music'

  return (
    <>
      <MusicHeader tab="discover" />
      <FilterBar count={t('musicFromSource', { source })}>
        <Segments
          label={t('type')}
          value={kind}
          options={[
            { value: 'all', label: t('all') },
            { value: 'albums', label: t('musicViewAlbums') },
            { value: 'songs', label: t('musicViewSongs') },
            { value: 'artists', label: t('musicViewArtists') },
          ]}
          onChange={(value) => update('kind', value)}
        />
        {fresh ? null : (
          <FilterMenu
            label={t('musicGenreFilter')}
            anyLabel={t('all')}
            value={genre}
            options={MUSIC_CHART_GENRES.map(({ key }) => ({ value: key, label: t(`musicChartGenre.${key}`) }))}
            onChange={(value) => update('genre', value)}
          />
        )}
        {fresh || !COUNTRY_CHARTS[gridKind] ? null : (
          <FilterMenu
            label={t('musicRegionFilter')}
            anyLabel={t('musicRegionAny')}
            value={region}
            options={MUSIC_CHART_COUNTRIES.map((code) => ({
              value: code,
              label: regionName.of(code.toUpperCase()) ?? code,
            }))}
            onChange={(value) => update('region', value)}
          />
        )}
        {grid ? <ClearFilters to={clearTo} label={t('filmsClearFilters')} /> : null}
      </FilterBar>
      {grid ? (
        <ChartGrid
          chartId={fresh ? 'albums-new' : spotify ? 'songs-spotify' : (countryChart ?? TOP_CHARTS[gridKind])}
          fallback={spotify ? countryChart : undefined}
          kind={fresh ? 'albums' : gridKind}
          genre={fresh || countryChart ? undefined : genreId(genre)}
          country={countryChart ? region : undefined}
        />
      ) : (
        <DiscoverRails kind={kind} />
      )}
    </>
  )
}

interface Chart {
  key: string
  title: string
  /** Where "All" goes: the same chart as a grid. */
  more: string
  chartId: MusicChartId
  kind: ChartKind
  genre?: number
  country?: string
  /** The chart shown instead when this one cannot be read. */
  fallback?: Chart
}

/**
 * The songs people play most where the browser's language is spoken: Spotify's daily chart there,
 * or Apple Music's where Spotify does not chart, such as mainland China.
 */
function localSongs(country: string, regionName: string, t: TFunction): Chart {
  const chart = (source: string, chartId: MusicChartId): Chart => ({
    key: 'local-songs',
    title: t('musicLocalSongs', { region: regionName, source }),
    more: `${musicTabPaths.discover}?${new URLSearchParams({ kind: 'songs', region: country })}`,
    chartId,
    kind: 'songs',
    country,
  })
  const apple = chart('Apple Music', 'songs-country')
  return isSpotifyCountry(country) ? { ...chart('Spotify', 'songs-spotify'), fallback: apple } : apple
}

function chartsFor(kind: DiscoverKind, t: TFunction, local: Chart | null): Chart[] {
  const near = local ? [local] : []
  const more = (query: Record<string, string>) => `${musicTabPaths.discover}?${new URLSearchParams(query)}`
  const top = (of: ChartKind, title: string): Chart => ({
    key: `top-${of}`,
    title,
    more: more({ kind: of, chart: 'top' }),
    chartId: TOP_CHARTS[of],
    kind: of,
  })
  const fresh: Chart = {
    key: 'new',
    title: t('musicNewReleases'),
    more: more({ chart: 'new' }),
    chartId: 'albums-new',
    kind: 'albums',
  }
  const of = kind === 'all' ? 'albums' : kind
  const genres = MUSIC_DISCOVER_RAIL_GENRES[kind].map(
    (key): Chart => ({
      key: `genre-${key}`,
      title: t(`musicChartGenre.${key}`),
      more: more({ kind: of, genre: key }),
      chartId: TOP_CHARTS[of],
      kind: of,
      genre: genreId(key),
    }),
  )
  switch (kind) {
    case 'albums':
      return [fresh, top('albums', t('musicTopAlbums')), ...genres]
    case 'songs':
      return [...near, top('songs', t('musicTopSongs')), ...genres]
    case 'artists':
      return [top('artists', t('musicTopArtists')), ...genres]
    default:
      return [
        fresh,
        ...near,
        top('albums', t('musicTopAlbums')),
        top('songs', t('musicTopSongs')),
        top('artists', t('musicTopArtists')),
        ...genres,
      ]
  }
}

function DiscoverRails({ kind }: { kind: DiscoverKind }) {
  const { t, i18n } = useTranslation()
  const country = localChartCountry(navigator.languages ?? [navigator.language])
  const regionName = country && new Intl.DisplayNames([i18n.language], { type: 'region' }).of(country.toUpperCase())
  const local =
    country && kind !== 'albums' && kind !== 'artists' ? localSongs(country, regionName || country, t) : null
  const charts = chartsFor(kind, t, local)
  // The genre tiles follow the top charts on the opening view.
  const tilesAt = kind === 'all' ? charts.findIndex((chart) => chart.key === 'top-artists') + 1 : -1
  return (
    <div className="pb-14">
      {charts.map((chart, index) => (
        <div key={`${kind}:${chart.key}`}>
          {index === tilesAt ? <GenreTiles /> : null}
          <ChartRail chart={chart} />
        </div>
      ))}
    </div>
  )
}

/** Every genre as a tile that opens its albums. */
function GenreTiles() {
  const { t } = useTranslation()
  return (
    <Rail title={t('musicBrowseGenres')}>
      {MUSIC_CHART_GENRES.map(({ key }) => (
        <GenreTile
          key={key}
          genre={key}
          name={t(`musicChartGenre.${key}`)}
          to={`${musicTabPaths.discover}?${new URLSearchParams({ genre: key })}`}
        />
      ))}
    </Rail>
  )
}

function ChartRail({ chart, eager = false }: { chart: Chart; eager?: boolean }) {
  const { t } = useTranslation()
  const marks = useHeldAlbums()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(eager)

  useEffect(() => {
    if (visible) return
    const node = containerRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible])

  const query = useMusicChart(
    chart.chartId,
    { genre: chart.genre, country: chart.country, pageSize: RAIL_SIZE },
    { enabled: visible },
  )
  const items = query.data?.pages[0]?.results ?? []
  const pending = query.data?.pages[0]?.pending
  if (visible && query.error && chart.fallback) return <ChartRail chart={chart.fallback} eager />
  if (visible && !query.isPending && !query.error && !pending && items.length === 0) return null
  const loading = !visible || query.isPending
  return (
    <div ref={containerRef}>
      <Rail
        title={chart.title}
        action={
          <Link to={chart.more} className="font-semibold text-[14px] text-ink-2 hover:text-ink">
            {t('filmsAll')}
          </Link>
        }
      >
        {query.error ? (
          <ChartRetry retry={() => void query.refetch()} />
        ) : pending ? (
          <p role="status" className="py-6 text-sm text-ink-3">
            {t('musicChartPreparing')}
          </p>
        ) : loading ? (
          Array.from({ length: 8 }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
            <div key={index} className="w-[168px] flex-none">
              <Skeleton
                className={`aspect-square w-full bg-glass ${chart.kind === 'artists' ? 'rounded-full' : 'rounded-[10px]'}`}
              />
              <Skeleton className="mt-2.5 h-4 w-3/4 bg-glass" />
            </div>
          ))
        ) : (
          items.map((item) => <ChartCard key={item.mediaKey} item={item} marks={marks} className={CARD_WIDTH} />)
        )}
      </Rail>
    </div>
  )
}

function ChartGrid({
  chartId,
  fallback,
  kind,
  genre,
  country,
}: {
  chartId: MusicChartId
  /** The chart shown instead when this one cannot be read. */
  fallback?: MusicChartId
  kind: ChartKind
  genre?: number
  country?: string
}) {
  const { t } = useTranslation()
  const marks = useHeldAlbums()
  const query = useMusicChart(chartId, { genre, country, pageSize: GRID_SIZE })
  const items = query.data?.pages.flatMap((page) => page.results) ?? []
  const sentinel = useRef<HTMLDivElement | null>(null)
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query

  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasNextPage) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting && !isFetchingNextPage) void fetchNextPage()
      },
      { rootMargin: '480px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  if (query.isPending) return <AlbumGridSkeleton count={18} />
  if (query.error && fallback) return <ChartGrid chartId={fallback} kind={kind} genre={genre} country={country} />
  if (query.error) return <ChartRetry retry={() => void query.refetch()} />
  if (items.length === 0 && query.data?.pages[0]?.pending) return <EmptyList>{t('musicChartPreparing')}</EmptyList>
  if (items.length === 0) return <EmptyList>{t('musicDiscoverNoMatch')}</EmptyList>
  return (
    <>
      <AlbumGrid label={t(kind === 'artists' ? 'musicViewArtists' : 'filmsTabDiscover')}>
        {items.map((item) => (
          <ChartCard key={item.mediaKey} item={item} marks={marks} />
        ))}
      </AlbumGrid>
      <div ref={sentinel} className="flex min-h-10 items-center justify-center pb-10 text-[13px] text-ink-3">
        {query.data?.pages.at(-1)?.pending
          ? t('musicChartPreparing')
          : isFetchingNextPage
            ? t('loadingMore')
            : hasNextPage
              ? null
              : t('noMoreMedia')}
      </div>
    </>
  )
}

function ChartRetry({ retry }: { retry: () => void }) {
  const { t } = useTranslation()
  return (
    <EmptyList
      action={
        <Button onClick={retry} variant="outline">
          {t('retry')}
        </Button>
      }
    >
      {t('musicDiscoverFailed')}
    </EmptyList>
  )
}

interface HeldAlbums {
  find: (item: MusicChartItem) => LibraryAlbum | undefined
  play: ReturnType<typeof usePlayAlbum>
}

/** The drive's albums, to open and play a charted album the drive holds without asking MusicBrainz. */
function useHeldAlbums(): HeldAlbums {
  const library = useLibraryAlbums()
  const play = usePlayAlbum()
  const albums = library.data ?? []
  return {
    find: (item) =>
      item.resourceType === 'album'
        ? albums.find((album) => sameMusicName(album.title, item.title) && sameMusicName(album.artist, item.artist))
        : undefined,
    play,
  }
}

function ChartCard({ item, marks, className }: { item: MusicChartItem; marks: HeldAlbums; className?: string }) {
  const { t } = useTranslation()
  if (item.resourceType === 'artist') {
    return (
      <ArtistCard
        to={chartItemPath(item)}
        name={item.title}
        subtitle={null}
        coverUrl={item.thumbnailUrl}
        className={className}
      />
    )
  }
  const held = marks.find(item)
  const caption = [item.artist, movement(item.standing, t), held ? t('musicInLibrary') : null]
    .filter(Boolean)
    .join(' · ')
  return (
    <AlbumCard
      to={held ? albumPath(held.mediaKey) : chartItemPath(item)}
      title={item.title}
      subtitle={caption || null}
      coverUrl={item.thumbnailUrl}
      onPlay={held ? () => void marks.play(held.mediaKey) : undefined}
      className={className}
    />
  )
}

/** How a song moved since the day before: up or down so many places, new, or back on the chart. */
function movement(standing: MusicChartStanding | null, t: (key: string) => string): string | null {
  if (!standing) return null
  if (standing.entry) return t(standing.entry === 'new' ? 'musicChartNew' : 'musicChartReturning')
  if (!standing.move) return null
  return standing.move > 0 ? `▲${standing.move}` : `▼${-standing.move}`
}

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback
}
