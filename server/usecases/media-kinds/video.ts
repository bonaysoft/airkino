// Films and series: TMDB titles, filed as a Movie, or as an Episode under its Season under its
// Series. A series file whose episode is unknown goes on its season, or on the series.

import type { MediaSchedule } from '@server/domain/calendar'
import { type MediaFilePlacement, placeArchivedFile, readAbsoluteEpisode, readEpisode } from '@server/domain/media-file'
import { rankScanCandidates } from '@server/domain/scan-match'
import {
  type CardDetails,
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
import { addonSources, noteMetadataBusy, resolveSourceTarget, type SourceTarget } from '@server/modules/metadata'
import { isPro } from '@server/modules/platform'
import { RequestItemInvalidError } from '@server/modules/requests'
import { parseAirkinoDownloadResourceType } from '@shared/download-metadata'
import { type FulfilmentRules, isUpgrade, type VideoTier } from '@shared/fulfilment-rules'
import { parseTmdbMediaKey } from '@shared/media-key'
import {
  AIRING_SERIES_STATUSES,
  type MediaDetails,
  type MediaSeasonDetails,
  type StorageScanFileMedia,
} from '@shared/types'
import type { Deps } from '../deps'
import { videoSearchPlan } from '../video-release-search'
import { ACTIVE_DOWNLOAD, fetchOnce } from './fetch'
import type { FulfilmentOutcome, FulfilmentRun, MediaKind } from './kind'

/** How many newly aired episodes of one season start in one run. */
const EPISODES_PER_RUN = 4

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
  requestedItem({ mediaKey, seasonNumber, bookFormat }) {
    const media = parseTmdbMediaKey(mediaKey)
    if (!media) return null
    if (bookFormat) throw new RequestItemInvalidError('Only a book takes a format.')
    if (media.kind === 'movie') {
      if (seasonNumber !== undefined) throw new RequestItemInvalidError('Only a series takes a season.')
      return movieKey(media.tmdbId)
    }
    if (seasonNumber === undefined) throw new RequestItemInvalidError('A series is requested one season at a time.')
    return seasonKey(media.tmdbId, seasonNumber)
  },

  async describeRequested(deps, { mediaKey, seasonNumber }) {
    const media = parseTmdbMediaKey(mediaKey)
    if (!media) throw new RequestItemInvalidError('This item cannot be requested.')
    if (media.kind === 'movie' || seasonNumber === undefined) return this.itemOf(deps, mediaKey)
    const source = await resolveSourceTarget(deps, 'tmdb')
    return describeSeason(
      deps,
      media.tmdbId,
      seasonNumber,
      await deps.mediaProvider.season(source, media.tmdbId, seasonNumber),
    )
  },

  alsoCompletedBy() {
    return []
  },

  async requestPlans(deps, request) {
    return [await this.searchPlan(deps, request, { bookFormat: 'ebook' })]
  },

  async fulfil(run) {
    if (run.request.seasonNumber !== null) return fulfilSeason(this, run)
    return fetchOnce(run, async () => [await this.searchPlan(run.deps, run.request, { bookFormat: 'ebook' })])
  },

  async followUp(run) {
    const { request, rules, now } = run
    // Upgrades run only on Pro, even when they were turned on before the licence ended.
    if (!(await isPro(run.deps)) || (await this.followUpAt(run)) === null) {
      await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
      return { kind: 'skipped' }
    }
    const current = (request.release?.grade ?? null) as VideoTier | null
    const plan = await this.searchPlan(run.deps, request, { bookFormat: 'ebook' })
    const upgradeRules: FulfilmentRules = { ...rules, video: { ...rules.video, tiers: upgradeTiers(rules, current) } }
    const found = await run.search(plan, upgradeRules)
    if (!found.outcome.choice || !isUpgrade(rules.video, current, found.outcome.choice.grade)) {
      await run.note({
        fulfilment: null,
        fulfilmentMessage: null,
        lastSearchedAt: now,
        nextSearchAt: now + run.interval,
      })
      return { kind: 'skipped' }
    }
    const download = await run.start(found, `${now}:upgrade`)
    await run.note({ fulfilment: null, fulfilmentMessage: null, lastSearchedAt: now, nextSearchAt: null })
    return { kind: 'started', downloadIds: [download.id] }
  },

  async followUpAt({ request, rules, now, interval }) {
    const current = (request.release?.grade ?? null) as VideoTier | null
    return rules.video.upgrade && isUpgrade(rules.video, current, rules.video.upgradeCeiling) ? now + interval : null
  },

  downloadCategory() {
    return null
  },
}

function seasonKey(tmdbId: number, seasonNumber: number): CatalogKey {
  return { type: 'Season', series: { provider: PROVIDERS.tmdbTv, externalId: String(tmdbId) }, seasonNumber }
}

/**
 * Puts a season in the catalog with each episode TMDB lists, aired or not, so the library holds
 * the season once it holds every one of them. Returns the season's item.
 */
async function describeSeason(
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
 * A season request (ADR 0022): a finished season with nothing held is fetched as one pack when
 * the rules find one, otherwise its aired episodes one by one, newly aired ones as they appear.
 * It completes once the library holds every episode, which it can only once the season has ended.
 */
async function fulfilSeason(kind: MediaKind, run: FulfilmentRun): Promise<FulfilmentOutcome> {
  const { deps, request, now, interval } = run
  const tmdb = parseTmdbMediaKey(request.mediaKey)
  if (!tmdb || request.seasonNumber === null) return { kind: 'skipped' }
  const seasonNumber = request.seasonNumber
  const season = await deps.mediaProvider.season(await resolveSourceTarget(deps, 'tmdb'), tmdb.tmdbId, seasonNumber)
  // Episodes TMDB lists since the last run join the season, so it is not held without them.
  await describeSeason(deps, tmdb.tmdbId, seasonNumber, season)
  if (await run.completeIfHeld()) return { kind: 'skipped' }
  const today = new Date(now).toISOString().slice(0, 10)
  const aired = season.episodes.filter((episode) => episode.airDate && episode.airDate <= today)
  const nextAirDate =
    season.episodes
      .map((episode) => episode.airDate)
      .filter((date): date is string => Boolean(date && date > today))
      .sort()[0] ?? null
  const held = new Set(
    (await deps.mediaFilesRepo.listByTitles('series', [tmdb.tmdbId], seasonNumber)).flatMap((file) =>
      file.episodeNumber === null ? [] : [file.episodeNumber],
    ),
  )
  const downloads = await run.downloads()
  const inFlight = downloads.filter((download) => ACTIVE_DOWNLOAD.has(download.status))
  const searched = { lastSearchedAt: now, nextSearchAt: now + interval, nextAirDate }
  if (inFlight.some((download) => !readEpisode(download.spec.title ?? ''))) {
    // A season pack is downloading; it brings every episode.
    await run.note({ fulfilment: null, fulfilmentMessage: null, ...searched })
    return { kind: 'skipped' }
  }
  const coming = new Set(inFlight.flatMap((download) => readEpisode(download.spec.title ?? '')?.episodeNumber ?? []))
  const missing = aired.filter((episode) => !held.has(episode.episodeNumber) && !coming.has(episode.episodeNumber))
  if (missing.length === 0) {
    const nothingYet = aired.length === 0 && downloads.length === 0
    await run.note({
      fulfilment: nothingYet ? 'waiting' : null,
      fulfilmentMessage: nothingYet ? 'not-aired' : null,
      ...searched,
    })
    return nothingYet ? { kind: 'waiting', message: 'not-aired' } : { kind: 'skipped' }
  }

  // A finished season with nothing held is fetched as one pack when the rules find one.
  if (missing.length === season.episodes.length && !nextAirDate) {
    const found = await run.search(await kind.searchPlan(deps, request, { bookFormat: 'ebook' }))
    if (found.outcome.choice) {
      const download = await run.start(found, `${now}:pack`)
      await run.note({ fulfilment: null, fulfilmentMessage: null, ...searched })
      return { kind: 'started', downloadIds: [download.id] }
    }
  }
  const started: string[] = []
  for (const episode of missing.slice(0, EPISODES_PER_RUN)) {
    const plan = await kind.searchPlan(deps, request, {
      episode: { number: episode.episodeNumber, episodeCount: season.episodes.length },
      bookFormat: 'ebook',
    })
    const found = await run.search(plan)
    if (!found.outcome.choice) continue
    started.push((await run.start(found, `${now}:e${episode.episodeNumber}`)).id)
  }
  if (started.length > 0) {
    await run.note({ fulfilment: null, fulfilmentMessage: null, ...searched })
    return { kind: 'started', downloadIds: started }
  }
  const fetchedBefore = downloads.length > 0
  await run.note({
    fulfilment: fetchedBefore ? null : 'waiting',
    fulfilmentMessage: fetchedBefore ? null : 'no-release',
    ...searched,
  })
  return fetchedBefore ? { kind: 'skipped' } : { kind: 'waiting', message: 'no-release' }
}

/** The tiers above `current`, up to the ceiling, best first. */
function upgradeTiers(rules: FulfilmentRules, current: VideoTier | null): FulfilmentRules['video']['tiers'] {
  const order = ['2160p-hdr', '2160p', '1080p', '720p'] as const
  const ceiling = order.indexOf(rules.video.upgradeCeiling)
  const have = current ? order.indexOf(current) : order.length
  const tiers = order.slice(ceiling, have) as VideoTier[]
  return (tiers.length > 0 ? tiers : [rules.video.upgradeCeiling]) as FulfilmentRules['video']['tiers']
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
export async function readTitle(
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
