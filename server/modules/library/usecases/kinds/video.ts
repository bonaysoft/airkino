// Films and series in the library: TMDB titles, filed as a Movie, or as an Episode under its
// Season under its Series. A series file whose episode is unknown goes on its season, or on the
// series.

import { type MediaFilePlacement, placeArchivedFile, readAbsoluteEpisode } from '@server/kernel/domain/media-file'
import type { MediaSchedule } from '@server/modules/metadata'
import { addonSources, noteMetadataBusy, resolveSourceTarget, type SourceTarget } from '@server/modules/metadata'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import { parseTmdbMediaKey } from '@shared/media-key'
import { AIRING_SERIES_STATUSES } from '@shared/types/library'
import type { MediaDetails, MediaSeasonDetails } from '@shared/types/metadata'
import type { StorageScanFileMedia } from '@shared/types/storage'
import { type CatalogKey, type ExternalId, episodeKey, movieKey, PROVIDERS, seriesKey } from '../../domain/item-keys'
import { rankScanCandidates } from '../../domain/scan-match'
import type { CardDetails, CatalogCard, CatalogNode, FileMediaInfo, FilePlacement } from '../../ports'
import type { LibraryKind, LibraryKindDeps } from './kind'

type Deps = LibraryKindDeps

/** A TMDB title and where in it a file sits. */
interface TitlePlace {
  kind: 'movie' | 'tv'
  tmdbId: number
  seasonNumber: number | null
  episodeNumber: number | null
}

export const videoLibraryKind: LibraryKind = {
  id: 'video',

  owns({ mediaKey, category }) {
    const type = parseAirkinoDownloadResourceType(category)
    return parseTmdbMediaKey(mediaKey) !== null && (type === 'movie' || type === 'tv' || type === null)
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

  async refresh(deps, item) {
    const source = await resolveSourceTarget(deps, 'tmdb')
    const { key } = item
    if (key.type === 'Movie') {
      const tmdbId = Number(key.externalId)
      const { card } = await readTitle(deps, source, 'movie', tmdbId)
      await deps.libraryCatalog.refreshCard(
        key,
        card.details?.releases ? card : withReleases(card, await readReleases(deps, source, tmdbId)),
      )
      return
    }
    if (key.type === 'Series') {
      const tmdbId = Number(key.externalId)
      const { card } = await readTitle(deps, source, 'tv', tmdbId)
      await recordEpisodes(deps, source, tmdbId, new Date())
      await deps.libraryCatalog.refreshCard(key, card)
      return
    }
    if (key.type === 'Episode') {
      const tmdbId = Number(key.series.externalId)
      const season = await deps.mediaProvider.season(source, tmdbId, key.seasonNumber)
      const { card } = episodeNode(season, key.episodeNumber)
      await deps.libraryCatalog.refreshCard(key, card ?? {})
    }
  },
}

/** A season's item. */
export function seasonKey(tmdbId: number, seasonNumber: number): CatalogKey {
  return { type: 'Season', series: { provider: PROVIDERS.tmdbTv, externalId: String(tmdbId) }, seasonNumber }
}

/**
 * Puts a season in the catalog with each episode TMDB lists, aired or not, so the library holds
 * the season once it holds every one of them. Returns the season's item.
 */
export async function describeSeason(
  deps: Deps,
  tmdbId: number,
  seasonNumber: number,
  season: MediaSeasonDetails,
): Promise<string> {
  const title = await placeTitle(deps, { kind: 'tv', tmdbId, seasonNumber, episodeNumber: null })
  const episodes = season.episodes.map(
    (episode): CatalogNode => ({
      key: episodeKey(tmdbId, seasonNumber, episode.episodeNumber),
      indexNumber: episode.episodeNumber,
      parentIndexNumber: seasonNumber,
      card: episodeCard(season, episode.episodeNumber),
    }),
  )
  const [first, ...rest] = episodes
  if (first) await deps.libraryCatalog.describe({ ...title, items: [...title.items, first], siblings: rest })
  return (await deps.libraryCatalog.describe(title)).at(-1) as string
}

/**
 * The items a file of a title goes under, with the cards of those the catalog does not know yet:
 * the film; or the series, its season and the episode, as far as the file is placed.
 */
async function placeTitle(deps: Deps, place: TitlePlace): Promise<FilePlacement> {
  const source = await resolveSourceTarget(deps, 'tmdb')
  if (place.kind === 'movie') {
    const key = movieKey(place.tmdbId)
    if (await deps.libraryCatalog.knows(key)) return { collection: 'movies', items: [{ key }] }
    const read = await readTitle(deps, source, 'movie', place.tmdbId)
    if (read.card.details?.releases) return { collection: 'movies', items: [{ key, ...read, fresh: true }] }
    // A film whose releases could not be read now is read again by the refresher.
    const releases = await readReleases(deps, source, place.tmdbId).catch(() => null)
    return {
      collection: 'movies',
      items: [{ key, ...read, card: withReleases(read.card, releases ?? undefined), fresh: releases !== null }],
    }
  }
  const series = seriesKey(place.tmdbId)
  const items: CatalogNode[] = [
    (await deps.libraryCatalog.knows(series))
      ? { key: series }
      : { key: series, ...(await readTitle(deps, source, 'tv', place.tmdbId)), fresh: false },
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
      : { key: seasonItem, indexNumber: seasonNumber, ...seasonNode(await readSeason(), seasonNumber) },
  )
  if (place.episodeNumber === null) return { collection: 'tvshows', items }
  const episodeNumber = place.episodeNumber
  const episode = episodeKey(place.tmdbId, seasonNumber, episodeNumber)
  const numbers = { indexNumber: episodeNumber, parentIndexNumber: seasonNumber }
  items.push(
    (await deps.libraryCatalog.knows(episode))
      ? { key: episode, ...numbers }
      : { key: episode, ...numbers, ...episodeNode(await readSeason(), episodeNumber) },
  )
  return { collection: 'tvshows', items }
}

/** A film's dated releases by kind, read with its schedule as the calendar shows them. */
async function readReleases(deps: Deps, source: SourceTarget, tmdbId: number): Promise<CardReleases> {
  const today = new Date().toISOString().slice(0, 10)
  return (await deps.mediaProvider.schedule(source, 'movie', tmdbId, { from: today, to: today })).releases
}

type CardReleases = NonNullable<CardDetails['releases']>

function withReleases(card: CatalogCard, releases: CardReleases | undefined): CatalogCard {
  return releases ? { ...card, details: { ...card.details, releases } } : card
}

/** A film's or series' card and outside ids, as TMDB describes it. */
async function readTitle(
  deps: Deps,
  source: SourceTarget,
  kind: 'movie' | 'tv',
  tmdbId: number,
): Promise<{ card: CatalogCard; externalIds: ExternalId[] }> {
  const details = await deps.mediaProvider.details(source, kind, tmdbId, 'US')
  // The details read remembers the film's collection and releases, so this reads nothing more.
  const facts = kind === 'movie' ? await deps.mediaProvider.titleFacts(source, kind, tmdbId) : null
  const card = { ...titleCard(details), ...(facts?.collectionId ? { tmdbCollectionId: facts.collectionId } : {}) }
  return {
    card: withReleases(card, facts?.releases),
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
    // A film's day on the calendar.
    ...(details.kind === 'movie' && details.releaseInfo?.releaseDate
      ? { premiereDate: details.releaseInfo.releaseDate.slice(0, 10) }
      : {}),
    details: {
      originalTitle: details.originalTitle,
      overview: details.overview,
      genres: details.genres,
      ...(details.posterUrl ? { posterPath: details.posterUrl } : {}),
      ...(details.backdropUrl ? { backdropPath: details.backdropUrl } : {}),
      ...(details.logoUrl ? { logoPath: details.logoUrl } : {}),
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

/** A season's card, and whether it was read: a placeholder is read again by the refresher. */
function seasonNode(season: MediaSeasonDetails | null, seasonNumber: number): Pick<CatalogNode, 'card' | 'fresh'> {
  return { card: seasonCard(season, seasonNumber), fresh: season !== null }
}

function episodeNode(season: MediaSeasonDetails | null, episodeNumber: number): Pick<CatalogNode, 'card' | 'fresh'> {
  const found = season?.episodes.some((candidate) => candidate.episodeNumber === episodeNumber) ?? false
  return { card: episodeCard(season, episodeNumber), fresh: found }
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

/** How far around today a series' episodes are kept as items, for the calendar. */
const EPISODES_BEFORE_DAYS = 31
const EPISODES_AFTER_DAYS = 120
const DAY_MS = 86_400_000

/**
 * Makes the item of a series the catalog does not know from one read of its card, which counts as
 * its refresh. Its episodes, which the calendar shows, are read by `recordEpisodes`, which it
 * returns for the caller to run when it can.
 */
export async function describeNewSeries(
  deps: Deps,
  tmdbId: number,
): Promise<{ itemId: string; recordEpisodes: () => Promise<void> }> {
  const source = await resolveSourceTarget(deps, 'tmdb')
  const read = await readTitle(deps, source, 'tv', tmdbId)
  const ids = await deps.libraryCatalog.describe({
    collection: 'tvshows',
    items: [{ key: seriesKey(tmdbId), ...read, fresh: true }],
  })
  return { itemId: ids.at(-1) as string, recordEpisodes: () => recordEpisodes(deps, source, tmdbId, new Date()) }
}

/**
 * Records the episodes of a series that air around `now` as items with their air dates: one
 * schedule read, the episodes the catalog does not know created virtual, the others re-dated.
 */
async function recordEpisodes(deps: Deps, source: SourceTarget, tmdbId: number, now: Date): Promise<void> {
  const day = (offset: number) => new Date(now.getTime() + offset * DAY_MS).toISOString().slice(0, 10)
  const schedule = await deps.mediaProvider.schedule(source, 'tv', tmdbId, {
    from: day(-EPISODES_BEFORE_DAYS),
    to: day(EPISODES_AFTER_DAYS),
  })
  const series = seriesKey(tmdbId)
  const airTimes = await readAirTimes(deps, schedule, now)
  for (const episode of schedule.episodes) {
    const key = episodeKey(tmdbId, episode.seasonNumber, episode.episodeNumber)
    const airTime = airTimes.get(`s${episode.seasonNumber}e${episode.episodeNumber}`)
    const card: CatalogCard = {
      title: episode.episodeTitle ?? `Episode ${episode.episodeNumber}`,
      premiereDate: episode.date,
      details: { seasonFinale: episode.seasonFinale, ...(airTime ? { airTime } : {}) },
    }
    if (await deps.libraryCatalog.refreshCard(key, card)) continue
    await deps.libraryCatalog.describe({
      collection: 'tvshows',
      items: [
        { key: series },
        { key, indexNumber: episode.episodeNumber, parentIndexNumber: episode.seasonNumber, card },
      ],
    })
  }
}

/**
 * The instants a series' coming episodes air, by `s<season>e<episode>`, when the TVmaze source is
 * on: one read for the series. An extra: without it the episodes show on their days.
 */
async function readAirTimes(deps: Deps, schedule: MediaSchedule, now: Date): Promise<Map<string, string>> {
  const none = new Map<string, string>()
  const today = now.toISOString().slice(0, 10)
  if (!deps.airTimes || !schedule.externalIds || !schedule.episodes.some((episode) => episode.date >= today)) {
    return none
  }
  const baseUrl = (await addonSources(deps, 'tvmaze'))?.tvmaze
  if (!baseUrl) return none
  try {
    return await deps.airTimes.airTimes(baseUrl, schedule.externalIds)
  } catch (error) {
    if (await noteMetadataBusy(deps, error, Date.now())) return none
    throw error
  }
}
