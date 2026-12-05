import {
  AIRING_SERIES_STATUSES,
  METADATA_ADDON_IDS,
  type MediaExternalRating,
  type MediaSourceKind,
  type MemberMetadataPreferences,
  type MetadataAddon,
  type MetadataAddonId,
  type MetadataAddonPatch,
  type MetadataPreferences,
  type MetadataPreferencesPatch,
  type MetadataRefreshInterval,
  type MetadataSample,
  type MetadataSampleProvider,
} from '@shared/types'
import { doubanCoverPath } from './books'
import { warmCalendarSchedules } from './calendar-schedules'
import type { Deps } from './deps'
import { catalogArchivedFile } from './media-server'
import { getAppRuntimeConfig, resolveMusicTargets, resolveSourceTarget } from './media-sources'
import {
  ADDON_NAMES,
  addonRecords,
  addonSources,
  addonTarget,
  bangumiSource,
  enabledAddons,
  isOn,
  isSwitchable,
  type KeyedAddonId,
  needsOwnKey,
  servedByAirMeta,
  toAddon,
} from './metadata-addon-state'
import { readCountryMusicChart, readSpotifyChart } from './music-charts'
import { novelCatalogueAccess } from './novels'
import type { AddonTarget, MediaDetailsCoreFacts, SourceTarget } from './ports'
import { ResourceConflictError } from './resource-errors'

// What each card on the Sources tab reads as its sample: Dune: Part Two, OK Computer, Harry
// Potter and the Philosopher's Stone, and Frieren.
const SAMPLE_MOVIE = { tmdbId: 693134, imdbId: 'tt15239678' }
const SAMPLE_ALBUM_KEY = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
const SAMPLE_BOOK_KEY = 'openlibrary:work:OL82563W'
const SAMPLE_BANGUMI_ID = 400602
const SAMPLE_ARTIST = { name: 'Radiohead', wikidataId: 'Q44190' }
// Severance on TVmaze (by IMDb id), and Frieren's first episode on ani.zip (by TMDB id).
const SAMPLE_SERIES = { title: 'Severance', imdbId: 'tt11280740' }
const SAMPLE_ANIME = { title: 'Frieren', tmdbId: 209867 }
// 诡秘之主 on 起点 and 高攀 on 晋江.
const SAMPLE_NOVEL_IDS = { qidian: '1010868264', jjwxc: '4472787' } as const
// 《三体》 on Douban Book, and The Three-Body Problem's English edition on Google Books.
const SAMPLE_DOUBAN_BOOK_ID = '2567698'
const SAMPLE_BOOK_ISBN = '9780765382030'

const REFRESH_INTERVAL_MS: Record<MetadataRefreshInterval, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
  monthly: 30 * 24 * 60 * 60 * 1000,
}
/** How many library files one refresh pass re-reads; the next pass continues. */
const REFRESH_BATCH_LIMIT = 40

export async function listMetadataAddons(deps: Deps): Promise<MetadataAddon[]> {
  const [records, served] = await Promise.all([addonRecords(deps), servedByAirMeta(deps)])
  return METADATA_ADDON_IDS.map((id) => toAddon(id, records.get(id), served.has(id)))
}

export async function updateMetadataAddon(
  deps: Deps,
  id: MetadataAddonId,
  patch: MetadataAddonPatch,
): Promise<MetadataAddon> {
  const [records, served] = await Promise.all([addonRecords(deps), servedByAirMeta(deps)])
  const current = records.get(id)
  const apiKey = patch.apiKey === undefined ? (current?.apiKey ?? null) : patch.apiKey.trim() || null
  const enabled = patch.enabled ?? isOn(id, current, served.has(id))
  if (!isSwitchable(id) && patch.enabled === false) {
    throw new ResourceConflictError(`${ADDON_NAMES[id]} needs no credentials and is always on.`)
  }
  if (enabled && !toAddon(id, current, served.has(id)).available) {
    throw new ResourceConflictError(`${ADDON_NAMES[id]} is read only through AirMeta, which does not serve it now.`)
  }
  if (enabled && needsOwnKey(id, served.has(id)) && !apiKey) {
    throw new ResourceConflictError(`${ADDON_NAMES[id]} needs an API key before it can be turned on.`)
  }
  return toAddon(id, await deps.metadataSettingsRepo.saveAddon(id, { enabled, apiKey }), served.has(id))
}

/** Where fanart.tv is read when the administrator has it on; null when it is off. */
export async function fanartTarget(deps: Deps): Promise<AddonTarget | null> {
  return (await enabledAddons(deps)).targets.fanart ?? null
}

export function getMetadataPreferences(deps: Deps): Promise<MetadataPreferences> {
  return deps.metadataSettingsRepo.getPreferences()
}

export function updateMetadataPreferences(deps: Deps, patch: MetadataPreferencesPatch): Promise<MetadataPreferences> {
  return deps.metadataSettingsRepo.savePreferences(patch)
}

export async function getMemberMetadataPreferences(deps: Deps, userId: string): Promise<MemberMetadataPreferences> {
  return { language: await deps.metadataSettingsRepo.getMemberLanguage(userId) }
}

/** A member's own display language; null goes back to the instance's default. */
export async function setMemberMetadataPreferences(
  deps: Deps,
  userId: string,
  preferences: MemberMetadataPreferences,
): Promise<MemberMetadataPreferences> {
  await deps.metadataSettingsRepo.saveMemberLanguage(userId, preferences.language)
  return preferences
}

/** Asks for every library item to be re-read now; the scheduled passes work through them. */
export async function requestMetadataRefresh(deps: Deps, credentialsSecret: string): Promise<MetadataPreferences> {
  await deps.metadataSettingsRepo.savePreferences({ refreshRequestedAt: new Date().toISOString() })
  await refreshLibraryMetadata(deps, credentialsSecret)
  return deps.metadataSettingsRepo.getPreferences()
}

/**
 * Re-reads the metadata of library files older than the refresh interval, or than the last
 * refresh an admin asked for, a batch at a time. Series TMDB lists as still airing are re-read
 * daily whatever the interval, so new episodes' titles and stills arrive. A pass that leaves
 * nothing stale records the time as the last full refresh.
 */
export async function refreshLibraryMetadata(
  deps: Deps,
  credentialsSecret: string,
  now = new Date(),
): Promise<{ refreshed: number; failed: number }> {
  const preferences = await deps.metadataSettingsRepo.getPreferences()
  const requested = preferences.refreshRequestedAt
  const notBefore = (interval: MetadataRefreshInterval) => {
    const byInterval = new Date(now.getTime() - REFRESH_INTERVAL_MS[interval]).toISOString()
    return requested && requested > byInterval ? requested : byInterval
  }
  const records = await deps.mediaServerCatalog.listStaleCataloguedFiles(
    { before: notBefore(preferences.refreshInterval), airingBefore: notBefore('daily') },
    REFRESH_BATCH_LIMIT,
  )
  let refreshed = 0
  let failed = 0
  const checkedSeries = new Set<number>()
  for (const record of records) {
    try {
      if (await catalogArchivedFile(deps, credentialsSecret, record)) refreshed += 1
      else failed += 1
    } catch (error) {
      failed += 1
      console.warn(
        JSON.stringify({
          event: 'metadata.refresh.failed',
          mediaFileId: record.id,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
    if (record.mediaType === 'series' && !checkedSeries.has(record.tmdbId)) {
      checkedSeries.add(record.tmdbId)
      await recordSeriesAiring(deps, record.tmdbId, now)
    }
  }
  if (records.length < REFRESH_BATCH_LIMIT && failed === 0) {
    await deps.metadataSettingsRepo.savePreferences({ lastRefreshedAt: now.toISOString() })
  }
  await warmCalendarSchedules(deps, now)
  return { refreshed, failed }
}

/** Notes whether TMDB lists a series as still airing; an unreadable status keeps the last one. */
async function recordSeriesAiring(deps: Deps, tmdbId: number, now: Date) {
  try {
    const details = await deps.mediaProvider.details(await resolveSourceTarget(deps, 'tmdb'), 'tv', tmdbId, 'US')
    const airing = details.status !== null && AIRING_SERIES_STATUSES.includes(details.status)
    await deps.mediaServerCatalog.recordSeriesAiring(tmdbId, airing, now.toISOString())
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'metadata.refresh.series_status_failed',
        tmdbId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
  }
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
    return { ok: true, provider, ...sample, latencyMs: Date.now() - started }
  } catch (error) {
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
        mode: await sourceMode(deps, 'tmdb'),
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
        mode: await sourceMode(deps, 'musicbrainz'),
        language: null,
      }
    }
    case 'openlibrary': {
      const book = await deps.bookProvider.details(await resolveSourceTarget(deps, 'openlibrary'), SAMPLE_BOOK_KEY)
      return {
        title: book.title,
        subtitle: book.authors.join(', ') || null,
        imageUrl: book.coverUrl,
        imageShape: 'poster',
        mode: await sourceMode(deps, 'openlibrary'),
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
        mode: null,
        language: null,
      }
    }
    case 'fanart': {
      const target = await sampleTarget(deps, 'fanart')
      const source = await resolveSourceTarget(deps, 'tmdb', language).catch(() => null)
      const logo = await deps.metadataAddons.fanartLogo(
        target,
        { kind: 'movie', tmdbId: SAMPLE_MOVIE.tmdbId },
        artworkLanguage(source),
      )
      if (!logo) throw new Error('fanart.tv has no logo for the sample title.')
      return { title: 'Dune: Part Two', subtitle: null, imageUrl: logo, imageShape: 'logo', mode: null, language: null }
    }
    case 'bangumi': {
      const subject = await deps.metadataAddons.bangumiSubject(await bangumiSource(deps), SAMPLE_BANGUMI_ID)
      return {
        title: subject.nameCn ?? subject.name,
        subtitle: subject.score ? String(subject.score) : null,
        imageUrl: subject.imageUrl,
        imageShape: 'poster',
        mode: null,
        language: null,
      }
    }
    case 'deezer': {
      await keylessSample(deps, 'deezer')
      const [cover] = (await deps.musicArtwork?.albumCovers([
        { key: SAMPLE_ALBUM_KEY, title: 'OK Computer', artist: 'Radiohead' },
      ])) ?? [undefined]
      if (!cover) throw new Error('Deezer has no cover for the sample album.')
      return plainSample('OK Computer', 'Radiohead', cover.thumbnailUrl, 'square')
    }
    case 'applemusic': {
      await keylessSample(deps, 'applemusic')
      const page = await readCountryMusicChart(deps, { country: 'us', kind: 'albums', page: 1, pageSize: 1 })
      const top = page.results[0]
      if (!top) throw new Error('Apple Music has no chart for the United States.')
      return plainSample(top.title, top.artist, top.thumbnailUrl, 'square')
    }
    case 'kworb': {
      await keylessSample(deps, 'kworb')
      const page = await readSpotifyChart(deps, { country: 'jp', page: 1, pageSize: 1 })
      const top = page.results[0]
      if (!top) throw new Error('kworb.net has no Spotify chart for Japan.')
      return plainSample(top.title, top.artist, top.thumbnailUrl, 'square')
    }
    case 'listenbrainz': {
      const sources = await keylessSample(deps, 'listenbrainz')
      const page = await deps.musicProvider.discover(
        { ...(await resolveMusicTargets(deps)), listenBrainzBaseUrl: sources.listenbrainz ?? null },
        { mode: 'popular', range: 'week', chartType: 'albums', releaseType: 'album', page: 1, pageSize: 1 },
      )
      const top = page.results[0]
      if (!top) throw new Error('ListenBrainz has no chart this week.')
      return plainSample(top.title, top.artist, top.coverArt.frontThumbnailUrl ?? top.coverArt.frontUrl, 'square')
    }
    case 'wikipedia': {
      const sources = await keylessSample(deps, 'wikipedia')
      const { biography } = await deps.artistProfile.profile(sources, { wikidataId: SAMPLE_ARTIST.wikidataId })
      if (!biography) throw new Error('Wikipedia has no summary for the sample artist.')
      return plainSample(SAMPLE_ARTIST.name, biography.summary, null, 'square')
    }
    case 'tvmaze': {
      const sources = await keylessSample(deps, 'tvmaze')
      const times = await deps.airTimes.airTimes(sources.tvmaze as string, { tvdb: null, imdb: SAMPLE_SERIES.imdbId })
      const first = [...times.values()].sort()[0]
      if (!first) throw new Error('TVmaze has no air times for the sample series.')
      return plainSample(SAMPLE_SERIES.title, first.slice(0, 10), null, 'poster')
    }
    case 'doubanbook': {
      const sources = await keylessSample(deps, 'doubanbook')
      if (!deps.bookAddons) throw new Error('Douban Book cannot be read here.')
      const book = await deps.bookAddons.doubanBook(sources.doubanbook as string, SAMPLE_DOUBAN_BOOK_ID)
      return plainSample(
        book.title,
        book.rating ? `${book.rating.toFixed(1)} · ${book.authors.join(', ')}` : null,
        doubanCoverPath(book.coverUrl),
        'poster',
      )
    }
    case 'googlebooks': {
      const sources = await keylessSample(deps, 'googlebooks')
      const volume = await deps.bookAddons?.googleByIsbn(sources.googlebooks as string, SAMPLE_BOOK_ISBN)
      if (!volume) throw new Error('Google Books has no volume for the sample ISBN.')
      return plainSample(volume.title, volume.authors.join(', ') || null, volume.coverUrl, 'poster')
    }
    case 'anizip': {
      const sources = await keylessSample(deps, 'anizip')
      const airing = await deps.animeEpisodes.airing(sources.anizip as string, SAMPLE_ANIME.tmdbId, 1)
      if (!airing) throw new Error('ani.zip has no mapping for the sample anime.')
      return plainSample(SAMPLE_ANIME.title, airing.date, null, 'poster')
    }
    case 'daosearch': {
      const access = await novelCatalogueAccess(deps)
      if (!access) throw new Error('DaoSearch is unavailable.')
      const novel = await access.catalogue.novel('qidian', SAMPLE_NOVEL_IDS.qidian, access.key, language)
      return {
        ...plainSample(novel.title, novel.author || null, novel.coverUrl, 'poster'),
        attributionUrl: novel.attributionUrl,
      }
    }
    case 'qidian':
    case 'jjwxc': {
      const sources = await keylessSample(deps, provider)
      const [chapter] = await deps.novelProvider.chapters(
        sources[provider] as string,
        provider,
        SAMPLE_NOVEL_IDS[provider],
      )
      if (!chapter) throw new Error('No chapters are available for the sample novel.')
      return plainSample(chapter.title, chapter.volume, null, 'poster')
    }
  }
}

function plainSample(
  title: string,
  subtitle: string | null,
  imageUrl: string | null,
  imageShape: SampleBody['imageShape'],
): SampleBody {
  return { title, subtitle, imageUrl, imageShape, mode: null, language: null }
}

/** Where a keyless add-on's card reads its sample. */
async function keylessSample(deps: Deps, id: Parameters<typeof addonSources>[1]) {
  const sources = await addonSources(deps, id, { evenIfOff: true })
  if (!sources) throw new Error(`AirMeta does not serve ${ADDON_NAMES[id]} now.`)
  return sources
}

async function sourceMode(deps: Deps, kind: MediaSourceKind) {
  return (await getAppRuntimeConfig(deps))[kind].mode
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

function fanartLogo(deps: Deps, target: AddonTarget, facts: EnrichmentFacts, source: SourceTarget) {
  const title =
    facts.kind === 'movie'
      ? ({ kind: 'movie', tmdbId: facts.id } as const)
      : facts.ids.tvdb
        ? ({ kind: 'tv', tvdbId: facts.ids.tvdb } as const)
        : null
  if (!title) return null
  return deps.metadataAddons.fanartLogo(target, title, artworkLanguage(source)).catch(() => null)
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
