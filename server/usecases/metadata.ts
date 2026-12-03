import {
  AIRING_SERIES_STATUSES,
  METADATA_ADDON_IDS,
  type MediaDetails,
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
import type { Deps } from './deps'
import { catalogArchivedFile } from './media-server'
import { getAppRuntimeConfig, resolveMusicTargets, resolveSourceTarget } from './media-sources'
import type { AddonTarget, MetadataAddonRecord, MetadataProviderId, SourceTarget } from './ports'
import { ResourceConflictError } from './resource-errors'

/** The providers that need an API key: the administrator's, or AirMeta's when it serves them. */
type KeyedAddonId = Exclude<MetadataAddonId, 'bangumi'>
const KEYED_ADDONS: Record<MetadataAddonId, boolean> = { omdb: true, fanart: true, mdblist: true, bangumi: false }

const ADDON_NAMES: Record<MetadataAddonId, string> = {
  omdb: 'OMDb',
  fanart: 'fanart.tv',
  mdblist: 'MDBList',
  bangumi: 'Bangumi',
}

/** Each keyed add-on's own API, read with the administrator's key. */
const KEYED_ADDON_IDS: readonly KeyedAddonId[] = ['omdb', 'fanart', 'mdblist']

const DIRECT_ADDON_BASE: Record<KeyedAddonId, string> = {
  omdb: 'https://www.omdbapi.com',
  fanart: 'https://webservice.fanart.tv/v3',
  mdblist: 'https://api.mdblist.com',
}

// What each card on the Sources tab reads as its sample: Dune: Part Two, OK Computer, Harry
// Potter and the Philosopher's Stone, and Frieren.
const SAMPLE_MOVIE = { tmdbId: 693134, imdbId: 'tt15239678' }
const SAMPLE_ALBUM_KEY = 'musicbrainz:release-group:b1392450-e666-3926-a536-22c65f834433'
const SAMPLE_BOOK_KEY = 'openlibrary:work:OL82563W'
const SAMPLE_BANGUMI_ID = 400602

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
  if (enabled && needsOwnKey(id, served.has(id)) && !apiKey) {
    throw new ResourceConflictError(`${ADDON_NAMES[id]} needs an API key before it can be turned on.`)
  }
  return toAddon(id, await deps.metadataSettingsRepo.saveAddon(id, { enabled, apiKey }), served.has(id))
}

function toAddon(id: MetadataAddonId, record: MetadataAddonRecord | undefined, served: boolean): MetadataAddon {
  return {
    id,
    enabled: isOn(id, record, served),
    requiresKey: needsOwnKey(id, served),
    servedByAirMeta: served,
    keyHint: record?.apiKey ? record.apiKey.slice(-4) : null,
    updatedAt: record?.updatedAt ?? null,
  }
}

async function addonRecords(deps: Deps): Promise<Map<MetadataAddonId, MetadataAddonRecord>> {
  const records = (await deps.metadataSettingsRepo?.listAddons()) ?? []
  return new Map(records.map((record) => [record.id, record]))
}

/** The keyed add-ons AirMeta lists, so they need no key of the administrator's. */
async function servedByAirMeta(deps: Deps): Promise<Set<MetadataAddonId>> {
  const listed = new Set<MetadataProviderId>((await deps.metadataCloud?.providers()) ?? [])
  return new Set(METADATA_ADDON_IDS.filter((id) => KEYED_ADDONS[id] && listed.has(id as MetadataProviderId)))
}

function needsOwnKey(id: MetadataAddonId, served: boolean): boolean {
  return KEYED_ADDONS[id] && !served
}

/** An add-on the administrator never set is on when AirMeta serves it; once set, their choice holds. */
function isOn(id: MetadataAddonId, record: MetadataAddonRecord | undefined, served: boolean): boolean {
  return record ? record.enabled : KEYED_ADDONS[id] && served
}

/** Where fanart.tv is read when the administrator has it on; null when it is off. */
export async function fanartTarget(deps: Deps): Promise<AddonTarget | null> {
  return (await enabledAddons(deps)).targets.fanart ?? null
}

/** Where each turned-on keyed add-on reads; one with neither a key nor AirMeta counts as off. */
async function enabledAddons(
  deps: Deps,
): Promise<{ targets: Partial<Record<KeyedAddonId, AddonTarget>>; bangumi: boolean }> {
  const [records, served] = await Promise.all([addonRecords(deps), servedByAirMeta(deps)])
  const targets: Partial<Record<KeyedAddonId, AddonTarget>> = {}
  for (const id of KEYED_ADDON_IDS) {
    const record = records.get(id)
    if (!isOn(id, record, served.has(id))) continue
    const target = addonTarget(deps, id, record?.apiKey ?? null, served.has(id))
    if (target) targets[id] = target
  }
  return { targets, bangumi: isOn('bangumi', records.get('bangumi'), false) }
}

/** The administrator's key reads the provider itself; without one, AirMeta when it serves the add-on. */
function addonTarget(deps: Deps, id: KeyedAddonId, apiKey: string | null, served: boolean): AddonTarget | null {
  if (apiKey) return { baseUrl: DIRECT_ADDON_BASE[id], apiKey }
  const baseUrl = served ? deps.metadataCloud?.baseUrl(id) : undefined
  return baseUrl ? { baseUrl, apiKey: null } : null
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
      const subject = await deps.metadataAddons.bangumiSubject(SAMPLE_BANGUMI_ID)
      return {
        title: subject.nameCn ?? subject.name,
        subtitle: subject.score ? String(subject.score) : null,
        imageUrl: subject.imageUrl,
        imageShape: 'poster',
        mode: null,
        language: null,
      }
    }
  }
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

/**
 * Adds what the turned-on add-ons know to a title: OMDb and MDBList scores, a fanart.tv logo
 * when TMDB has none, and Bangumi's Chinese name and score for anime. An add-on that cannot answer
 * leaves the title as it was.
 */
export async function enrichMediaDetails(
  deps: Deps,
  details: MediaDetails,
  source: SourceTarget,
): Promise<MediaDetails> {
  const { targets, bangumi: bangumiOn } = await enabledAddons(deps)
  const imdbId = targets.omdb || targets.mdblist ? details.ids.imdb : null
  const [omdb, mdblist, logo, bangumi] = await Promise.all([
    targets.omdb && imdbId ? deps.metadataAddons.omdbRatings(targets.omdb, imdbId).catch(() => null) : null,
    targets.mdblist && imdbId
      ? deps.metadataAddons
          .mdblistRatings(targets.mdblist, details.kind === 'movie' ? 'movie' : 'show', imdbId)
          .catch(() => null)
      : null,
    targets.fanart && !details.logoUrl ? fanartLogo(deps, targets.fanart, details, source) : null,
    bangumiOn && isAnime(details) ? deps.metadataAddons.bangumiSearch(details.originalTitle).catch(() => null) : null,
  ])
  // OMDb's scores come first; MDBList adds the sources OMDb does not have.
  const ratings: MediaExternalRating[] = []
  for (const rating of [...(omdb?.ratings ?? []), ...(mdblist?.ratings ?? [])]) {
    if (!ratings.some((known) => known.source === rating.source)) ratings.push(rating)
  }
  if (bangumi?.score) {
    ratings.push({ source: 'bangumi', value: bangumi.score.toFixed(1), url: `https://bgm.tv/subject/${bangumi.id}` })
  }
  const enriched: MediaDetails = { ...details }
  if (ratings.length > 0) enriched.externalRatings = ratings
  if (logo) enriched.logoUrl = logo
  // TMDB often has no Chinese name for an anime; Bangumi's fills the gap.
  if (bangumi?.nameCn && source.language.startsWith('zh') && !source.originalLanguage && !hasChinese(details.title)) {
    enriched.title = bangumi.nameCn
  }
  return enriched
}

function fanartLogo(deps: Deps, target: AddonTarget, details: MediaDetails, source: SourceTarget) {
  const title =
    details.kind === 'movie'
      ? ({ kind: 'movie', tmdbId: details.id } as const)
      : details.ids.tvdb
        ? ({ kind: 'tv', tvdbId: details.ids.tvdb } as const)
        : null
  if (!title) return null
  return deps.metadataAddons.fanartLogo(target, title, artworkLanguage(source)).catch(() => null)
}

/** TMDB's Animation genre, by the names it gives it in the languages Airkino reads. */
const ANIMATION_GENRES = new Set(['Animation', '动画'])

/** Japanese animation, by its original language and TMDB's Animation genre. */
function isAnime(details: MediaDetails): boolean {
  return details.language === 'JA' && details.genres.some((genre) => ANIMATION_GENRES.has(genre))
}

/** Han characters without kana: a Chinese name rather than a Japanese or romanised one. */
function hasChinese(value: string): boolean {
  return /[一-鿿]/.test(value) && !/[぀-ヿ]/.test(value)
}
