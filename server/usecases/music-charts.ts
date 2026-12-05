import { parseMediaKey, parseMusicBrainzArtistKey } from '@shared/media-key'
import {
  MUSIC_ID_SOURCES,
  MUSIC_ID_TYPES,
  type MusicChartItem,
  type MusicIdSource,
  type MusicIdType,
  type ResourcePage,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import { findFanartArtistPhotos } from './music-artwork'
import {
  type MusicChartProvider,
  type MusicChartQuery,
  type MusicCountryChartQuery,
  type MusicIdMatch,
  type MusicIdQuery,
  MusicProviderError,
  type SpotifyChartQuery,
} from './ports'
import { MetadataBusyError } from './resource-errors'

export type MusicChartDeps = Partial<
  Pick<
    Deps,
    | 'metadataCloud'
    | 'metadataSettingsRepo'
    | 'metadataAddons'
    | 'musicCharts'
    | 'musicCountryCharts'
    | 'spotifyCharts'
    | 'musicIds'
  >
>

/**
 * One page of a Deezer chart, while Deezer is on and AirMeta serves it. An artist shows Deezer's
 * photo, and fanart.tv's only when Deezer has none and AirMeta has matched them to MusicBrainz.
 */
export async function readMusicChart(
  deps: MusicChartDeps,
  query: MusicChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const page = await withPageKeys(deps, await read(deps, (charts) => charts.chart(query)))
  const missing = page.results.flatMap((item) => {
    const mbid = item.resourceType === 'artist' && !item.thumbnailUrl ? parseMusicBrainzArtistKey(item.pageKey) : null
    return mbid ? [{ key: item.pageKey, mbid }] : []
  })
  const photos = await findFanartArtistPhotos(deps, missing)
  if (photos.size === 0) return page
  return {
    ...page,
    results: page.results.map((item) => {
      const photo = item.resourceType === 'artist' ? photos.get(item.pageKey) : undefined
      return photo ? { ...item, imageUrl: photo.imageUrl, thumbnailUrl: photo.thumbnailUrl } : item
    }),
  }
}

/** One page of Deezer's newest releases, likewise. */
export async function readNewMusicReleases(
  deps: MusicChartDeps,
  input: { page: number; pageSize: number },
): Promise<ResourcePage<MusicChartItem>> {
  return withPageKeys(deps, await read(deps, (charts) => charts.newReleases(input)))
}

/** One page of Apple Music's most played albums or songs in a country, while AirMeta serves Apple Music. */
export async function readCountryMusicChart(
  deps: MusicChartDeps,
  query: MusicCountryChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCountryCharts
  if (!charts || !(await addonSources(deps, 'applemusic'))) {
    throw new MusicProviderError('Apple Music cannot be read now.', 503, 'APPLE_MUSIC_UNAVAILABLE')
  }
  return withPageKeys(deps, await guard('Apple Music', 'APPLE_MUSIC_FAILED', () => charts.chart(query)))
}

/**
 * One page of Spotify's daily song chart of a country, from kworb.net while AirMeta serves it. Each
 * song shows the cover of the album MusicBrainz files it under, else of the very song on the
 * country's Apple Music chart or on Deezer, while each can be read.
 */
export async function readSpotifyChart(
  deps: MusicChartDeps,
  query: SpotifyChartQuery,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.spotifyCharts
  if (!charts || !(await addonSources(deps, 'kworb'))) {
    throw new MusicProviderError('kworb.net cannot be read now.', 503, 'KWORB_UNAVAILABLE')
  }
  const [page, deezer, appleMusic] = await Promise.all([
    guard('kworb.net', 'KWORB_FAILED', () => charts.chart(query)),
    addonSources(deps, 'deezer'),
    addonSources(deps, 'applemusic'),
  ])
  const matches = await matchEntries(deps, page.results)
  const songs = page.results.map((item, index) => ({
    item: withPageKey(item, matches[index]),
    releaseGroup: matches[index]?.musicbrainz?.releaseGroup ?? null,
  }))
  const results = await charts
    .covers({ country: query.country, songs, withDeezer: Boolean(deezer), withAppleMusic: Boolean(appleMusic) })
    .catch(() => songs.map((song) => song.item))
  return { ...page, results }
}

/** The entry by its id on its source, as its page key names it before it is matched. */
function sourceOf(item: MusicChartItem): MusicIdQuery | null {
  const parts = parseMediaKey(item.pageKey)
  const source = parts?.provider as MusicIdSource
  const type = parts?.resourceType as MusicIdType
  if (!parts || !MUSIC_ID_SOURCES.includes(source) || !MUSIC_ID_TYPES.includes(type)) return null
  return { source, type, id: parts.id, title: item.title, ...(item.artist ? { artist: item.artist } : {}) }
}

/**
 * What AirMeta has matched each entry to, in order, read in one batch; nothing for any entry while
 * AirMeta cannot answer, so the chart still shows.
 */
async function matchEntries(deps: MusicChartDeps, items: MusicChartItem[]): Promise<(MusicIdMatch | null)[]> {
  const queries = items.map(sourceOf)
  const asked = queries.filter((query): query is MusicIdQuery => query !== null)
  if (!deps.musicIds || asked.length === 0) return items.map(() => null)
  const answers = await deps.musicIds.match(asked).catch(() => [])
  let next = 0
  return queries.map((query) => (query ? (answers[next++] ?? null) : null))
}

/** The entry keyed by the MusicBrainz recording, release group or artist it is, when matched. */
function withPageKey(item: MusicChartItem, match: MusicIdMatch | null): MusicChartItem {
  const ids = match?.musicbrainz
  const [type, mbid] =
    item.resourceType === 'track'
      ? ['recording', ids?.recording]
      : item.resourceType === 'album'
        ? ['release-group', ids?.releaseGroup]
        : ['artist', ids?.artist]
  return mbid ? { ...item, pageKey: `musicbrainz:${type}:${mbid}` } : item
}

/** The page with each entry keyed by its MusicBrainz match. */
async function withPageKeys(
  deps: MusicChartDeps,
  page: ResourcePage<MusicChartItem>,
): Promise<ResourcePage<MusicChartItem>> {
  const matches = await matchEntries(deps, page.results)
  return { ...page, results: page.results.map((item, index) => withPageKey(item, matches[index])) }
}

async function read(
  deps: MusicChartDeps,
  load: (charts: MusicChartProvider) => Promise<ResourcePage<MusicChartItem>>,
): Promise<ResourcePage<MusicChartItem>> {
  const charts = deps.musicCharts
  if (!charts || !(await addonSources(deps, 'deezer'))) {
    throw new MusicProviderError('Deezer cannot be read now.', 503, 'DEEZER_UNAVAILABLE')
  }
  return guard('Deezer', 'DEEZER_FAILED', () => load(charts))
}

/** Reports a failure that is not already the provider's own as the provider being unreachable. */
async function guard<T>(name: string, code: string, load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (error instanceof MusicProviderError || error instanceof MetadataBusyError) throw error
    throw new MusicProviderError(`${name} could not be reached: ${String(error)}`, 502, code)
  }
}
