// Films and series: TMDB titles, filed as a Movie, or as an Episode under its Season under its
// Series. A series file whose episode is unknown goes on its season, or on the series.

import { type MediaFilePlacement, placeArchivedFile, readAbsoluteEpisode } from '@server/domain/media-file'
import { rankScanCandidates } from '@server/domain/scan-match'
import {
  type CatalogCard,
  type CatalogKey,
  type CatalogNode,
  type ExternalId,
  episodeKey,
  type FileMediaInfo,
  type FilePlacement,
  movieKey,
  PROVIDERS,
  seriesKey,
} from '@server/modules/library'
import { addonSources, resolveSourceTarget, type SourceTarget } from '@server/modules/metadata'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import { parseTmdbMediaKey } from '@shared/media-key'
import {
  AIRING_SERIES_STATUSES,
  type MediaDetails,
  type MediaSeasonDetails,
  type StorageScanFileMedia,
} from '@shared/types'
import type { Deps } from '../deps'
import { videoSearchPlan } from '../video-release-search'
import type { MediaKind } from './kind'

/** A TMDB title and where in it a file sits. */
interface TitlePlace {
  kind: 'movie' | 'tv'
  tmdbId: number
  seasonNumber: number | null
  episodeNumber: number | null
}

export const videoKind: MediaKind = {
  id: 'video',

  owns({ mediaKey, category }) {
    const type = parseAirkinoDownloadResourceType(category)
    return parseTmdbMediaKey(mediaKey) !== null && (type === 'movie' || type === 'tv' || type === null)
  },

  async archiveSubject(deps, download) {
    if (!this.owns({ mediaKey: download.resourceKey, category: download.spec.category ?? null })) return null
    const media = parseTmdbMediaKey(download.resourceKey)
    if (!media) return null
    const releaseTitle = download.spec.title ?? null
    const named = await resolveSourceTarget(deps, 'tmdb')
      .then((source) => deps.mediaProvider.details(source, media.kind, media.tmdbId, 'US'))
      .then(
        (details) => ({ title: details.englishTitle || details.title, year: Number(details.releaseYear) || null }),
        () => ({ title: releaseTitle || download.id, year: null }),
      )
    return media.kind === 'movie'
      ? { kind: 'movie', tmdbId: media.tmdbId, ...named }
      : { kind: 'series', tmdbId: media.tmdbId, releaseTitle, ...named }
  },

  async locate(deps, source) {
    if (source.from === 'match') {
      const { match } = source
      return placeTitle(deps, {
        kind: match.kind,
        tmdbId: match.tmdbId,
        seasonNumber: match.kind === 'tv' ? match.seasonNumber : null,
        episodeNumber: match.kind === 'tv' ? match.episodeNumber : null,
      })
    }
    if (source.from === 'scan') {
      const place = await identifyScannedFile(deps, source.collectionType, source.path)
      if (!place) return null
      return { ...(await placeTitle(deps, place)), mediaInfo: scannedMediaInfo(source.media) }
    }
    const { file } = source
    if (!this.owns(file)) return null
    const placed = placeArchivedFile(file)
    if (!placed) return null
    const tmdb = await resolveSourceTarget(deps, 'tmdb')
    const placement = { ...placed, ...(await absoluteEpisodePlacement(deps, tmdb, placed, file.fileName)) }
    const title = await placeTitle(deps, {
      kind: placement.mediaType === 'movie' ? 'movie' : 'tv',
      tmdbId: placement.tmdbId,
      seasonNumber: placement.seasonNumber,
      episodeNumber: placement.episodeNumber,
    })
    // The release title says the quality a file name often leaves out.
    return { ...title, mediaInfo: { quality: placement.quality } }
  },

  async searchPlan(deps, request, wanted) {
    const tmdb = parseTmdbMediaKey(request.mediaKey)
    if (!tmdb) throw new Error('Not a film or series key.')
    const plan = await videoSearchPlan(
      deps,
      { kind: tmdb.kind, tmdbId: tmdb.tmdbId },
      tmdb.kind === 'tv'
        ? {
            seasonNumber: request.seasonNumber ?? 1,
            episodeNumber: wanted.episode?.number ?? null,
            episodeCount: wanted.episode?.episodeCount ?? null,
          }
        : {},
    )
    const { summary } = plan
    return {
      display: { title: summary.title, year: summary.releaseYear, imageUrl: summary.posterUrl },
      mediaKind: 'video',
      target: plan.target,
      inputs: plan.inputs,
      unreleased: Boolean(summary.releaseYear && Number(summary.releaseYear) > new Date().getUTCFullYear()),
    }
  },

  itemKey(mediaKey) {
    const media = parseTmdbMediaKey(mediaKey)
    if (!media) return null
    return media.kind === 'movie' ? movieKey(media.tmdbId) : seriesKey(media.tmdbId)
  },

  async itemOf(deps, mediaKey) {
    const media = parseTmdbMediaKey(mediaKey)
    if (!media) throw new Error(`Not a film or series key: ${mediaKey}`)
    const placement = await placeTitle(deps, { ...media, seasonNumber: null, episodeNumber: null })
    return (await deps.libraryCatalog.describe(placement)).at(-1) as string
  },
}

/**
 * The items a file of a title goes under, with the cards of those the catalog does not know yet:
 * the film; or the series, its season and the episode, as far as the file is placed.
 */
export async function placeTitle(deps: Deps, place: TitlePlace): Promise<FilePlacement> {
  const source = await resolveSourceTarget(deps, 'tmdb')
  if (place.kind === 'movie') {
    const key = movieKey(place.tmdbId)
    if (await deps.libraryCatalog.knows(key)) return { collection: 'movies', items: [{ key }] }
    return { collection: 'movies', items: [{ key, ...(await readTitle(deps, source, 'movie', place.tmdbId)) }] }
  }
  const series = seriesKey(place.tmdbId)
  const items: CatalogNode[] = [
    (await deps.libraryCatalog.knows(series))
      ? { key: series }
      : { key: series, ...(await readTitle(deps, source, 'tv', place.tmdbId)) },
  ]
  if (place.seasonNumber === null) return { collection: 'tvshows', items }
  const seasonNumber = place.seasonNumber
  let season: Promise<MediaSeasonDetails | null> | null = null
  const readSeason = () => {
    season ??= deps.mediaProvider.season(source, place.tmdbId, seasonNumber).catch(() => null)
    return season
  }
  const seasonItem: CatalogKey = {
    type: 'Season',
    series: { provider: PROVIDERS.tmdbTv, externalId: String(place.tmdbId) },
    seasonNumber,
  }
  items.push(
    (await deps.libraryCatalog.knows(seasonItem))
      ? { key: seasonItem, indexNumber: seasonNumber }
      : { key: seasonItem, indexNumber: seasonNumber, card: seasonCard(await readSeason(), seasonNumber) },
  )
  if (place.episodeNumber === null) return { collection: 'tvshows', items }
  const episodeNumber = place.episodeNumber
  const episode = episodeKey(place.tmdbId, seasonNumber, episodeNumber)
  const numbers = { indexNumber: episodeNumber, parentIndexNumber: seasonNumber }
  items.push(
    (await deps.libraryCatalog.knows(episode))
      ? { key: episode, ...numbers }
      : { key: episode, ...numbers, card: episodeCard(await readSeason(), episodeNumber) },
  )
  return { collection: 'tvshows', items }
}

/** A film's or series' card, as TMDB describes it. */
/** A film's or series' card and outside ids, as TMDB describes it. */
export async function readTitle(
  deps: Deps,
  source: SourceTarget,
  kind: 'movie' | 'tv',
  tmdbId: number,
): Promise<{ card: CatalogCard; externalIds: ExternalId[] }> {
  const details = await deps.mediaProvider.details(source, kind, tmdbId, 'US')
  // The details read remembers the film's collection, so this reads nothing more.
  const collectionId =
    kind === 'movie' ? (await deps.mediaProvider.titleFacts(source, kind, tmdbId)).collectionId : null
  return {
    card: { ...titleCard(details), ...(collectionId ? { tmdbCollectionId: collectionId } : {}) },
    externalIds: details.ids.imdb ? [{ provider: PROVIDERS.imdb, externalId: details.ids.imdb }] : [],
  }
}

function titleCard(details: MediaDetails): CatalogCard {
  const year = Number(details.releaseYear)
  return {
    title: details.title,
    ...(year > 0 ? { year } : {}),
    ...(details.kind === 'tv' ? { status: seriesStatus(details.status) } : {}),
    ...(details.rating !== null ? { communityRating: details.rating } : {}),
    ...(details.kind === 'movie' ? runtimeOf(details.runtime) : {}),
    details: {
      originalTitle: details.originalTitle,
      overview: details.overview,
      genres: details.genres,
      ...(details.posterUrl ? { posterPath: details.posterUrl } : {}),
      ...(details.backdropUrl ? { backdropPath: details.backdropUrl } : {}),
    },
  }
}

const TICKS_PER_MINUTE = 60 * 10_000_000

/** A card's runtime, from the `2h 19m` a source gives. */
function runtimeOf(runtime: string | null): Pick<CatalogCard, 'runtimeTicks'> {
  const hours = Number(/(\d+)h/u.exec(runtime ?? '')?.[1] ?? 0)
  const minutes = hours * 60 + Number(/(\d+)m/u.exec(runtime ?? '')?.[1] ?? 0)
  return minutes > 0 ? { runtimeTicks: minutes * TICKS_PER_MINUTE } : {}
}

function seriesStatus(status: string | null): CatalogCard['status'] {
  if (status !== null && AIRING_SERIES_STATUSES.includes(status)) return 'Continuing'
  return status === 'Planned' ? 'Unreleased' : 'Ended'
}

function seasonCard(season: MediaSeasonDetails | null, seasonNumber: number): CatalogCard {
  if (!season) return { title: seasonNumber === 0 ? 'Specials' : `Season ${seasonNumber}` }
  return {
    title: season.title,
    ...(season.airDate ? { premiereDate: season.airDate, year: Number(season.airDate.slice(0, 4)) } : {}),
    details: { overview: season.overview, ...(season.posterUrl ? { posterPath: season.posterUrl } : {}) },
  }
}

function episodeCard(season: MediaSeasonDetails | null, episodeNumber: number): CatalogCard {
  const episode = season?.episodes.find((candidate) => candidate.episodeNumber === episodeNumber)
  if (!episode) return { title: `Episode ${episodeNumber}` }
  return {
    title: episode.title,
    ...(episode.airDate ? { premiereDate: episode.airDate, year: Number(episode.airDate.slice(0, 4)) } : {}),
    ...(episode.rating !== null ? { communityRating: episode.rating } : {}),
    ...runtimeOf(episode.runtime),
    details: { overview: episode.overview, ...(episode.stillUrl ? { stillPath: episode.stillUrl } : {}) },
  }
}

/**
 * The title a scanned video is, when a TMDB search for the title its path gives finds the one
 * candidate the match workspace would pick; null when it does not, or the path names no title.
 */
async function identifyScannedFile(
  deps: Deps,
  collectionType: 'movies' | 'tvshows',
  path: string,
): Promise<TitlePlace | null> {
  const guess = deps.scannedFiles.read(collectionType, path)
  if (!guess?.title.trim()) return null
  const results = await deps.mediaProvider.search(await resolveSourceTarget(deps, 'tmdb'), guess.title)
  const best = rankScanCandidates(guess, collectionType, results).find((candidate) => candidate.best)?.media
  if (!best || (best.kind !== 'movie' && best.kind !== 'tv')) return null
  if (best.kind === 'movie') return { kind: 'movie', tmdbId: best.id, seasonNumber: null, episodeNumber: null }
  return { kind: 'tv', tmdbId: best.id, seasonNumber: guess.seasonNumber, episodeNumber: guess.episodeNumber }
}

function scannedMediaInfo(media: StorageScanFileMedia | null): FileMediaInfo | undefined {
  if (!media) return undefined
  const info: FileMediaInfo = {
    ...(media.videoCodec ? { videoCodec: media.videoCodec } : {}),
    ...(media.audioCodec ? { audioCodec: media.audioCodec } : {}),
    ...(media.audioChannels !== null ? { channels: media.audioChannels } : {}),
  }
  return Object.keys(info).length > 0 ? info : undefined
}

/**
 * The season and episode of an anime episode file numbered from the start of the series
 * (`Title - 1100.mkv`): ani.zip, through AirMeta, says the day that episode aired, and TMDB's
 * episode of the series that aired that day (in the same order on a day with several) is it.
 * Nothing when the file names its season and episode, or the episode cannot be placed.
 */
async function absoluteEpisodePlacement(
  deps: Deps,
  source: SourceTarget,
  placement: MediaFilePlacement,
  fileName: string,
): Promise<Pick<MediaFilePlacement, 'seasonNumber' | 'episodeNumber'> | null> {
  if (placement.mediaType !== 'series' || placement.episodeNumber !== null) return null
  const absolute = readAbsoluteEpisode(fileName)
  if (absolute === null) return null
  const baseUrl = (await addonSources(deps, 'anizip'))?.anizip
  const airing = baseUrl ? await deps.animeEpisodes.airing(baseUrl, placement.tmdbId, absolute) : null
  if (!airing) return null
  const day = { from: airing.date, to: airing.date }
  const schedule = await deps.mediaProvider.schedule(source, 'tv', placement.tmdbId, day)
  const episode = schedule.episodes
    .filter((candidate) => candidate.date === airing.date)
    .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber)[airing.sameDayBefore]
  return episode ? { seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber } : null
}
