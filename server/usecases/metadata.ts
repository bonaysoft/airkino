import { MetadataBusyError } from '@server/kernel/errors'
import { seriesKey } from '@server/modules/library'
import type { AddonTarget, MediaDetailsCoreFacts, SourceTarget } from '@server/modules/metadata'
import {
  ADDON_NAMES,
  addonRecords,
  addonSources,
  addonTarget,
  bangumiSource,
  enabledAddons,
  fanartTarget,
  getAppRuntimeConfig,
  type KeyedAddonId,
  metadataCooldownUntil,
  noteMetadataBusy,
  resolveMusicTargets,
  resolveSourceTarget,
  servedByAirMeta,
} from '@server/modules/metadata'
import type {
  MediaExternalRating,
  MediaSeasonDetails,
  MediaSourceKind,
  MemberMetadataPreferences,
  MetadataPreferences,
  MetadataRefreshInterval,
  MetadataSample,
  MetadataSampleProvider,
} from '@shared/types'
import { getBook } from './books'
import { warmCalendarSchedules } from './calendar-schedules'
import type { Deps } from './deps'
import { readTitle } from './media-kinds/video'
import { readMusicChart } from './music-charts'

// What each card on the Sources tab reads as its sample: Dune: Part Two, OK Computer, Harry
// Potter and the Philosopher's Stone, and Frieren.
const SAMPLE_MOVIE = { tmdbId: 693134, imdbId: 'tt15239678' }
const SAMPLE_ALBUM_KEY = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
const SAMPLE_BOOK_KEY = 'openlibrary:edition:OL7353617M'
const SAMPLE_BANGUMI_ID = 400602
// Severance on TVmaze (by IMDb id), and Frieren's first episode on ani.zip (by TMDB id).
const SAMPLE_SERIES = { title: 'Severance', imdbId: 'tt11280740' }
const SAMPLE_ANIME = { title: 'Frieren', tmdbId: 209867 }
// 《三体》 on Douban Book, and The Three-Body Problem's English edition on Google Books.
const SAMPLE_DOUBAN_BOOK_ID = '2567698'

const REFRESH_INTERVAL_MS: Record<MetadataRefreshInterval, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
}
/** How many library files one refresh pass re-reads; the next pass continues. */
const REFRESH_BATCH_LIMIT = 40

const DEFAULT_METADATA_PREFERENCES: MetadataPreferences = {
  language: null,
  localizedArtwork: true,
  refreshInterval: 'weekly',
  lastRefreshedAt: null,
  refreshRequestedAt: null,
}

export async function getMetadataPreferences(deps: Deps): Promise<MetadataPreferences> {
  return (await deps.siteSettings.get('metadata_preferences')) ?? { ...DEFAULT_METADATA_PREFERENCES }
}

export async function updateMetadataPreferences(
  deps: Deps,
  patch: Partial<MetadataPreferences>,
): Promise<MetadataPreferences> {
  const next = { ...(await getMetadataPreferences(deps)), ...patch }
  await deps.siteSettings.set('metadata_preferences', next, Date.now())
  return next
}

export async function getMemberMetadataPreferences(deps: Deps, userId: string): Promise<MemberMetadataPreferences> {
  return { language: await deps.userSettings.get(userId, 'metadata_language') }
}

/** A member's own display language; null goes back to the instance's default. */
export async function setMemberMetadataPreferences(
  deps: Deps,
  userId: string,
  preferences: MemberMetadataPreferences,
): Promise<MemberMetadataPreferences> {
  await deps.userSettings.set(userId, 'metadata_language', preferences.language, Date.now())
  return preferences
}

/** Asks for every library item to be re-read now; the scheduled passes work through them. */
export async function requestMetadataRefresh(deps: Deps, credentialsSecret: string): Promise<MetadataPreferences> {
  await updateMetadataPreferences(deps, { refreshRequestedAt: new Date().toISOString() })
  await refreshLibraryMetadata(deps, credentialsSecret)
  return getMetadataPreferences(deps)
}

/**
 * Re-reads the cards of library films and episodes older than the refresh interval, or than the
 * last refresh an admin asked for, a batch at a time; an episode's series and season are read
 * with it. Series TMDB lists as still airing are re-read daily whatever the interval, so new
 * episodes' titles and stills arrive. A pass that leaves nothing stale records the time as the
 * last full refresh.
 */
export async function refreshLibraryMetadata(
  deps: Deps,
  _credentialsSecret: string,
  now = new Date(),
): Promise<{ refreshed: number; failed: number }> {
  const preferences = await getMetadataPreferences(deps)
  const requested = preferences.refreshRequestedAt ? Date.parse(preferences.refreshRequestedAt) : 0
  const notBefore = (interval: MetadataRefreshInterval) =>
    Math.max(now.getTime() - REFRESH_INTERVAL_MS[interval], requested)
  const items = await deps.libraryVideoItems.listStale(
    { before: notBefore(preferences.refreshInterval), airingBefore: notBefore('daily') },
    REFRESH_BATCH_LIMIT,
  )
  let refreshed = 0
  let failed = 0
  const source = items.length > 0 ? await resolveSourceTarget(deps, 'tmdb') : null
  const seriesRead = new Map<number, Promise<void>>()
  const seasonsRead = new Map<string, Promise<MediaSeasonDetails>>()
  for (const item of items) {
    if (!source) break
    try {
      if (item.key.type === 'Movie') {
        await deps.libraryCatalog.refreshCard(item.key, (await readTitle(deps, source, 'movie', item.tmdbId)).card)
      } else if (item.key.type === 'Episode') {
        const { seasonNumber, episodeNumber } = item.key
        let series = seriesRead.get(item.tmdbId)
        if (!series) {
          series = readTitle(deps, source, 'tv', item.tmdbId).then(
            async ({ card }) => void (await deps.libraryCatalog.refreshCard(seriesKey(item.tmdbId), card)),
          )
          seriesRead.set(item.tmdbId, series)
        }
        await series
        const seasonId = `${item.tmdbId}:${seasonNumber}`
        let season = seasonsRead.get(seasonId)
        if (!season) {
          season = deps.mediaProvider.season(source, item.tmdbId, seasonNumber)
          seasonsRead.set(seasonId, season)
        }
        const episode = (await season).episodes.find((candidate) => candidate.episodeNumber === episodeNumber)
        await deps.libraryCatalog.refreshCard(
          item.key,
          episode
            ? {
                title: episode.title,
                ...(episode.airDate ? { premiereDate: episode.airDate } : {}),
                ...(episode.rating !== null ? { communityRating: episode.rating } : {}),
                details: { overview: episode.overview, ...(episode.stillUrl ? { stillPath: episode.stillUrl } : {}) },
              }
            : {},
        )
      }
      refreshed += 1
    } catch (error) {
      if (error instanceof MetadataBusyError) throw error
      failed += 1
      console.warn(
        JSON.stringify({
          event: 'metadata.refresh.failed',
          tmdbId: item.tmdbId,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  }
  if (items.length < REFRESH_BATCH_LIMIT && failed === 0) {
    await updateMetadataPreferences(deps, { lastRefreshedAt: now.toISOString() })
  }
  await warmCalendarSchedules(deps, now)
  return { refreshed, failed }
}

/** Reads one known item through a provider's current settings, timing the read. */
/** `language` is the reader's, used when the admin has not set a display language. */
export async function readMetadataSample(
  deps: Deps,
  provider: MetadataSampleProvider,
  language?: string,
): Promise<MetadataSample> {
  const started = Date.now()
  try {
    const sample = await readSample(deps, provider, language)
    const latencyMs = Date.now() - started
    return { ok: true, provider, ...sample, latencyMs }
  } catch (error) {
    if (error instanceof MetadataBusyError) throw error
    return {
      ok: false,
      provider,
      message: error instanceof Error && error.message ? error.message : 'The read failed.',
      latencyMs: Date.now() - started,
    }
  }
}

type SampleBody = Omit<Extract<MetadataSample, { ok: true }>, 'ok' | 'provider' | 'latencyMs'>

async function readSample(deps: Deps, provider: MetadataSampleProvider, language?: string): Promise<SampleBody> {
  switch (provider) {
    case 'tmdb': {
      const source = await resolveSourceTarget(deps, 'tmdb', language)
      const item = await deps.mediaProvider.summary(source, 'movie', SAMPLE_MOVIE.tmdbId)
      return {
        title: source.originalLanguage ? item.originalTitle : item.title,
        subtitle: item.releaseYear,
        imageUrl: item.posterUrl,
        imageShape: 'poster',
        connection: await sourceConnection(deps, 'tmdb'),
        language: source.originalLanguage ? 'original' : source.language,
      }
    }
    case 'musicbrainz': {
      const album = await deps.musicProvider.details(await resolveMusicTargets(deps), SAMPLE_ALBUM_KEY)
      return {
        title: album.title,
        subtitle: album.artist,
        imageUrl: album.coverArt.frontThumbnailUrl ?? album.coverArt.frontUrl,
        imageShape: 'square',
        connection: await sourceConnection(deps, 'musicbrainz'),
        language: null,
      }
    }
    case 'openlibrary': {
      const source = await resolveSourceTarget(deps, 'openlibrary', language)
      const book = await deps.bookProvider.details(source, SAMPLE_BOOK_KEY)
      return {
        title: book.title,
        subtitle: book.authors.join(', ') || null,
        imageUrl: book.coverUrl,
        imageShape: 'poster',
        connection: await sourceConnection(deps, 'openlibrary'),
        language: null,
      }
    }
    case 'omdb':
    case 'mdblist': {
      const target = await sampleTarget(deps, provider)
      const { title, ratings } =
        provider === 'omdb'
          ? await deps.metadataAddons.omdbRatings(target, SAMPLE_MOVIE.imdbId)
          : await deps.metadataAddons.mdblistRatings(target, 'movie', SAMPLE_MOVIE.imdbId)
      return {
        title: title ?? SAMPLE_MOVIE.imdbId,
        subtitle: ratings.map((rating) => rating.value).join(' · ') || null,
        imageUrl: null,
        imageShape: 'poster',
        connection: null,
        language: null,
      }
    }
    case 'fanart': {
      const target = await fanartTarget(deps)
      if (!target) throw new Error('AirMeta does not serve fanart.tv and no instance key is set.')
      const source = await resolveSourceTarget(deps, 'tmdb', language).catch(() => null)
      const logo = await deps.metadataAddons.fanartLogo(
        target,
        { kind: 'movie', tmdbId: SAMPLE_MOVIE.tmdbId },
        artworkLanguage(source),
      )
      if (!logo) throw new Error('fanart.tv has no logo for the sample title.')
      return {
        title: 'Dune: Part Two',
        subtitle: null,
        imageUrl: logo,
        imageShape: 'logo',
        connection: null,
        language: null,
      }
    }
    case 'bangumi': {
      const subject = await deps.metadataAddons.bangumiSubject(await bangumiSource(deps), SAMPLE_BANGUMI_ID)
      return {
        title: subject.nameCn ?? subject.name,
        subtitle: subject.score ? String(subject.score) : null,
        imageUrl: subject.imageUrl,
        imageShape: 'poster',
        connection: null,
        language: null,
      }
    }
    case 'airmeta': {
      const [top] = (await readMusicChart(deps, { page: 1, pageSize: 1, genreId: 0, kind: 'albums' })).results
      if (!top) throw new Error('The chart has no entries.')
      return plainSample(top.title, top.artist, top.thumbnailUrl, 'square')
    }
    case 'tvmaze': {
      const sources = await keylessSample(deps, 'tvmaze')
      const times = await deps.airTimes.airTimes(sources.tvmaze as string, { tvdb: null, imdb: SAMPLE_SERIES.imdbId })
      const first = [...times.values()].sort()[0]
      if (!first) throw new Error('TVmaze has no air times for the sample series.')
      return plainSample(SAMPLE_SERIES.title, first.slice(0, 10), null, 'poster')
    }
    case 'doubanbook': {
      const key = `doubanbook:book:${SAMPLE_DOUBAN_BOOK_ID}`
      const book = await getBook(deps, key, language, true)
      return plainSample(book.title, book.authors.join(', ') || null, book.coverUrl, 'poster')
    }
    case 'anizip': {
      const sources = await keylessSample(deps, 'anizip')
      const airing = await deps.animeEpisodes.airing(sources.anizip as string, SAMPLE_ANIME.tmdbId, 1)
      if (!airing) throw new Error('ani.zip has no mapping for the sample anime.')
      return plainSample(SAMPLE_ANIME.title, airing.date, null, 'poster')
    }
  }
}

function plainSample(
  title: string,
  subtitle: string | null,
  imageUrl: string | null,
  imageShape: SampleBody['imageShape'],
): SampleBody {
  return { title, subtitle, imageUrl, imageShape, connection: null, language: null }
}

/** Where a keyless add-on's card reads its sample. */
async function keylessSample(deps: Deps, id: Parameters<typeof addonSources>[1]) {
  const sources = await addonSources(deps, id, { evenIfOff: true })
  if (!sources) throw new Error(`AirMeta does not serve ${ADDON_NAMES[id]} now.`)
  return sources
}

async function sourceConnection(deps: Deps, kind: MediaSourceKind) {
  return (await getAppRuntimeConfig(deps))[kind].connection
}

/** Where a keyed add-on's card reads its sample, whether or not the add-on is turned on. */
async function sampleTarget(deps: Deps, id: KeyedAddonId): Promise<AddonTarget> {
  const [records, served] = await Promise.all([addonRecords(deps), servedByAirMeta(deps)])
  const target = addonTarget(deps, id, records.get(id)?.apiKey ?? null, served.has(id))
  if (!target) throw new Error(`${ADDON_NAMES[id]} API key is missing.`)
  return target
}

/** The two-letter language title art should be in, or null when the original art is preferred. */
function artworkLanguage(source: SourceTarget | null): string | null {
  if (!source || source.localizedArtwork === false || source.originalLanguage) return null
  return source.language.slice(0, 2)
}

export interface MediaExtrasEnrichment {
  externalRatings: MediaExternalRating[]
  logoUrl: string | null
  title: string | null
}

type EnrichmentFacts = Pick<
  MediaDetailsCoreFacts,
  'kind' | 'id' | 'title' | 'originalTitle' | 'language' | 'genres' | 'ids' | 'logoUrl'
>

/**
 * Adds what the turned-on add-ons know for a title's extras: OMDb and MDBList scores, a
 * fanart.tv logo when TMDB has none, and Bangumi's Chinese name and score for anime. An add-on
 * that cannot answer leaves its slot empty.
 */
export async function enrichMediaExtras(
  deps: Deps,
  facts: EnrichmentFacts,
  fallbackLogoUrl: string | null,
  source: SourceTarget,
): Promise<MediaExtrasEnrichment> {
  const { targets, bangumi: bangumiTarget } = await enabledAddons(deps)
  const imdbId = targets.omdb || targets.mdblist ? facts.ids.imdb : null
  const existingLogoUrl = fallbackLogoUrl ?? facts.logoUrl
  const [omdb, mdblist, fanart, bangumi] = await Promise.all([
    targets.omdb && imdbId ? deps.metadataAddons.omdbRatings(targets.omdb, imdbId).catch(() => null) : null,
    targets.mdblist && imdbId
      ? deps.metadataAddons
          .mdblistRatings(targets.mdblist, facts.kind === 'movie' ? 'movie' : 'show', imdbId)
          .catch(() => null)
      : null,
    targets.fanart && !existingLogoUrl ? fanartLogo(deps, targets.fanart, facts, source) : null,
    bangumiTarget && isAnime(facts)
      ? deps.metadataAddons.bangumiSearch(bangumiTarget, facts.originalTitle).catch(() => null)
      : null,
  ])
  // OMDb's scores come first; MDBList adds the sources OMDb does not have.
  const externalRatings: MediaExternalRating[] = []
  for (const rating of [...(omdb?.ratings ?? []), ...(mdblist?.ratings ?? [])]) {
    if (!externalRatings.some((known) => known.source === rating.source)) externalRatings.push(rating)
  }
  if (bangumi?.score) {
    externalRatings.push({
      source: 'bangumi',
      value: bangumi.score.toFixed(1),
      url: `https://bgm.tv/subject/${bangumi.id}`,
    })
  }
  // TMDB often has no Chinese name for an anime; Bangumi's fills the gap.
  const title =
    bangumi?.nameCn && source.language.startsWith('zh') && !source.originalLanguage && !hasChinese(facts.title)
      ? bangumi.nameCn
      : null
  return {
    externalRatings,
    logoUrl: fallbackLogoUrl ?? fanart ?? null,
    title,
  }
}

async function fanartLogo(deps: Deps, target: AddonTarget, facts: EnrichmentFacts, source: SourceTarget) {
  const title =
    facts.kind === 'movie'
      ? ({ kind: 'movie', tmdbId: facts.id } as const)
      : facts.ids.tvdb
        ? ({ kind: 'tv', tvdbId: facts.ids.tvdb } as const)
        : null
  if (!title) return null
  const tracksCooldown = !target.apiKey
  try {
    if (tracksCooldown && (await metadataCooldownUntil(deps, Date.now())) !== null) return null
    return await deps.metadataAddons.fanartLogo(target, title, artworkLanguage(source))
  } catch (error) {
    if (tracksCooldown) await noteMetadataBusy(deps, error, Date.now()).catch(() => false)
    return null
  }
}

/** TMDB's Animation genre, by the names it gives it in the languages Airkino reads. */
const ANIMATION_GENRES = new Set(['Animation', '动画'])

/** Japanese animation, by its original language and TMDB's Animation genre. */
function isAnime(facts: Pick<EnrichmentFacts, 'language' | 'genres'>): boolean {
  return facts.language === 'JA' && facts.genres.some((genre) => ANIMATION_GENRES.has(genre))
}

/** Han characters without kana: a Chinese name rather than a Japanese or romanised one. */
function hasChinese(value: string): boolean {
  return /[一-鿿]/.test(value) && !/[぀-ヿ]/.test(value)
}
