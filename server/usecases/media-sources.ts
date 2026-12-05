import { patchStringMap } from '@server/domain/connection-patch'
import {
  type AppRuntimeConfig,
  type ConnectionPatch,
  DEFAULT_METADATA_LANGUAGE,
  type MediaSourceDetails,
  type MediaSourceHealth,
  type MediaSourceInput,
  type MediaSourceKind,
  type MediaSourceMode,
  type MediaSourceSummary,
  type MetadataPreferences,
  type TmdbRuntimeConfig,
} from '@shared/types'
import type { Deps } from './deps'
import { addonSources } from './metadata-addon-state'
import {
  type MediaSourceRecord,
  type MetadataProviderId,
  type MetadataReadOptions,
  type MusicSourceTargets,
  type SourceTarget,
  StaleWriteError,
} from './ports'
import { ResourceUnavailableError } from './resource-errors'

export const TMDB_DIRECT_API_BASE = 'https://api.themoviedb.org/3'
export const MUSICBRAINZ_DIRECT_API_BASE = 'https://musicbrainz.org/ws/2'
export const COVER_ART_ARCHIVE_DIRECT_BASE = 'https://coverartarchive.org'
export const OPEN_LIBRARY_DIRECT_BASE = 'https://openlibrary.org'

export async function listMediaSources(deps: Deps): Promise<MediaSourceSummary[]> {
  return (await deps.mediaSourcesRepo.list()).map(toSummary)
}

export async function getMediaSource(deps: Deps, id: string): Promise<MediaSourceDetails | null> {
  const record = await deps.mediaSourcesRepo.get(id)
  return record ? toDetails(record) : null
}

export async function getMediaSourceHealth(deps: Deps, id: string): Promise<MediaSourceHealth | null> {
  const record = await deps.mediaSourcesRepo.get(id)
  return record
    ? { status: record.healthStatus, message: record.healthMessage, checkedAt: record.healthCheckedAt }
    : null
}

export async function createMediaSource(deps: Deps, input: MediaSourceInput): Promise<MediaSourceSummary> {
  const normalized = normalizeCreateInput(input)
  return toSummary(await deps.mediaSourcesRepo.create(normalized))
}

export async function updateMediaSource(
  deps: Deps,
  id: string,
  input: ConnectionPatch<MediaSourceInput>,
): Promise<MediaSourceSummary | null> {
  const current = await deps.mediaSourcesRepo.get(id)
  if (!current) return null
  const credentials = patchStringMap(current.credentials, input.credentials)
  const options = patchStringMap(current.options, input.options)
  const resolvedMode = input.mode ?? resolveModeFromMaps(options, credentials)
  options.mode = resolvedMode

  const merged: MediaSourceInput = {
    description: input.description === null ? undefined : (input.description ?? current.description ?? undefined),
    kind: input.kind ?? current.kind,
    mode: resolvedMode,
    credentials,
    options,
    enabled: input.enabled ?? current.enabled,
  }
  const record = await deps.mediaSourcesRepo.update(id, merged, current.updatedAt)
  if (!record) throw new StaleWriteError()
  return record ? toSummary(record) : null
}

export async function deleteMediaSource(deps: Deps, id: string): Promise<boolean> {
  const current = await deps.mediaSourcesRepo.get(id)
  if (!current) return false
  const deleted = await deps.mediaSourcesRepo.delete(id, current.updatedAt)
  if (!deleted && (await deps.mediaSourcesRepo.get(id))) throw new StaleWriteError()
  return deleted
}

/** Each media source kind, the providers its mode governs, and the provider's own API. */
/** The providers a media source governs; the add-ons and ListenBrainz are read elsewhere. */
type SourceProviderId = Extract<MetadataProviderId, 'tmdb' | 'musicbrainz' | 'coverartarchive' | 'openlibrary'>

const SOURCE_PROVIDERS: Record<MediaSourceKind, readonly SourceProviderId[]> = {
  tmdb: ['tmdb'],
  // Covers come from Cover Art Archive, which keys them by MusicBrainz ids.
  musicbrainz: ['musicbrainz', 'coverartarchive'],
  openlibrary: ['openlibrary'],
}

const DIRECT_API_BASE: Record<SourceProviderId, string> = {
  tmdb: TMDB_DIRECT_API_BASE,
  musicbrainz: MUSICBRAINZ_DIRECT_API_BASE,
  coverartarchive: COVER_ART_ARCHIVE_DIRECT_BASE,
  openlibrary: OPEN_LIBRARY_DIRECT_BASE,
}

/** Providers that need the admin's own credentials when read directly. */
const NEEDS_CREDENTIALS: Record<MediaSourceKind, boolean> = { tmdb: true, musicbrainz: false, openlibrary: false }

const PROVIDER_NAMES: Record<MediaSourceKind, string> = {
  tmdb: 'TMDB',
  musicbrainz: 'MusicBrainz',
  openlibrary: 'Open Library',
}

function sourceKindOf(provider: SourceProviderId): MediaSourceKind {
  return provider === 'coverartarchive' ? 'musicbrainz' : provider
}

/**
 * Who titles are read for: the reader's interface language, and, for a signed-in member, their
 * id, so their own display language can be looked up. A bare string is the interface language.
 */
export type ReaderLanguage = string | { userId?: string; language?: string }

/**
 * Where to send one provider's API requests. The official (managed) mode reads AirMeta at
 * `{origin}/v1/{provider}` without credentials; the custom mode reads the provider's own API
 * with the admin's credentials. Without a configured source, TMDB, which has no keyless custom
 * mode, runs official, and MusicBrainz runs official only when AirMeta lists it, so an
 * unreachable AirMeta leaves it on its own API.
 */
export async function resolveSourceTarget(
  deps: Deps,
  provider: SourceProviderId,
  reader?: ReaderLanguage,
  options?: MetadataReadOptions,
): Promise<SourceTarget> {
  const kind = sourceKindOf(provider)
  const { userId, language: interfaceLanguage } = typeof reader === 'string' ? { language: reader } : (reader ?? {})
  const [record, preferences, memberLanguage] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  // A member's own choice, then the instance's default (Admin › Metadata › Preferences), then
  // the language the member reads the interface in.
  const wanted =
    memberLanguage ||
    preferences?.language ||
    interfaceLanguage ||
    record?.options.language ||
    DEFAULT_METADATA_LANGUAGE
  const original = wanted === 'original'
  const language = original ? DEFAULT_METADATA_LANGUAGE : wanted
  const mode = record ? resolveMediaSourceMode(record) : await defaultMode(deps, kind, options)
  const target = targetFor(deps, kind, provider, mode, record?.credentials ?? {}, language)
  if (preferences && !preferences.localizedArtwork) target.localizedArtwork = false
  if (original) target.originalLanguage = true
  if (options?.signal) target.signal = options.signal
  return target
}

async function readMemberLanguage(deps: Deps, userId: string): Promise<string | null> {
  return (await deps.metadataSettingsRepo?.getMemberLanguage(userId)) ?? null
}

/** The instance's metadata preferences; null when this deployment keeps none (tests, older stores). */
async function readMetadataPreferences(deps: Deps): Promise<MetadataPreferences | null> {
  return (await deps.metadataSettingsRepo?.getPreferences()) ?? null
}

/**
 * The MusicBrainz, Cover Art Archive and ListenBrainz targets music catalog requests use; no
 * ListenBrainz target while the administrator has it off.
 */
export async function resolveMusicTargets(deps: Deps, options?: MetadataReadOptions): Promise<MusicSourceTargets> {
  const [musicbrainz, coverArt, listenbrainz] = await Promise.all([
    resolveSourceTarget(deps, 'musicbrainz', undefined, options),
    resolveSourceTarget(deps, 'coverartarchive', undefined, options),
    addonSources(deps, 'listenbrainz', options),
  ])
  return { musicbrainz, coverArt, listenBrainzBaseUrl: listenbrainz?.listenbrainz ?? null }
}

async function defaultMode(deps: Deps, kind: MediaSourceKind, options?: MetadataReadOptions): Promise<MediaSourceMode> {
  if (NEEDS_CREDENTIALS[kind]) {
    if (SOURCE_PROVIDERS[kind].every((provider) => deps.metadataCloud?.baseUrl(provider))) return 'managed'
    throw new ResourceUnavailableError(`${PROVIDER_NAMES[kind]} media source is not configured.`)
  }
  return (await isManagedAvailable(deps, kind, options)) ? 'managed' : 'custom'
}

function targetFor(
  deps: Deps,
  kind: MediaSourceKind,
  provider: SourceProviderId,
  mode: MediaSourceMode,
  credentials: Record<string, string>,
  language: string,
): SourceTarget {
  if (mode === 'managed') {
    const baseUrl = deps.metadataCloud?.baseUrl(provider)
    if (!baseUrl) {
      throw new ResourceUnavailableError(
        `The official ${PROVIDER_NAMES[kind]} source is not available. Switch it to your own configuration.`,
      )
    }
    return { baseUrl, language }
  }
  if (!NEEDS_CREDENTIALS[kind]) return { baseUrl: DIRECT_API_BASE[provider], language }
  const apiKey = credentials.apiKey?.trim()
  if (!apiKey) throw new ResourceUnavailableError(`${PROVIDER_NAMES[kind]} API key is missing.`)
  return { baseUrl: DIRECT_API_BASE[provider], auth: { apiKey }, language }
}

/** AirMeta mirrors every provider this source kind governs. */
async function isManagedAvailable(deps: Deps, kind: MediaSourceKind, options?: MetadataReadOptions): Promise<boolean> {
  const cloud = deps.metadataCloud
  if (!cloud) return false
  const listed = new Set(await cloud.providers(options))
  return SOURCE_PROVIDERS[kind].every((provider) => listed.has(provider) && cloud.baseUrl(provider))
}

export async function getAppRuntimeConfig(deps: Deps): Promise<AppRuntimeConfig> {
  const [tmdb, musicbrainz, openlibrary, addons] = await Promise.all([
    runtimeConfigFor(deps, 'tmdb'),
    runtimeConfigFor(deps, 'musicbrainz'),
    runtimeConfigFor(deps, 'openlibrary'),
    deps.metadataSettingsRepo?.listAddons(),
  ])
  const { language: _musicLanguage, ...music } = musicbrainz
  const { language: _bookLanguage, ...books } = openlibrary
  return {
    tmdb,
    musicbrainz: music,
    openlibrary: books,
    novelsEnabled: addons?.some((addon) => addon.id === 'daosearch' && addon.enabled) ?? false,
  }
}

async function runtimeConfigFor(deps: Deps, kind: MediaSourceKind): Promise<TmdbRuntimeConfig> {
  const [record, managedAvailable] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    isManagedAvailable(deps, kind),
  ])
  const language = record?.options.language || DEFAULT_METADATA_LANGUAGE
  if (!record) {
    const mode = managedAvailable || NEEDS_CREDENTIALS[kind] ? 'managed' : 'custom'
    return { mode, managedAvailable, configured: mode === 'custom' || managedAvailable, language }
  }
  const mode = resolveMediaSourceMode(record)
  const configured =
    mode === 'managed'
      ? Boolean(deps.metadataCloud?.baseUrl(SOURCE_PROVIDERS[kind][0]))
      : !NEEDS_CREDENTIALS[kind] || Boolean(record.credentials.apiKey?.trim())
  return { mode, managedAvailable, configured, language }
}

export async function checkMediaSourceHealth(deps: Deps, id: string): Promise<MediaSourceHealth | null> {
  const record = await deps.mediaSourcesRepo.get(id)
  if (!record) return null

  const checkedAt = new Date().toISOString()
  const result = await probeMediaSource(deps, record)
  const updated = await deps.mediaSourcesRepo.setHealth(id, { ...result, checkedAt })
  if (!updated) return null

  return {
    status: updated.healthStatus === 'online' ? 'online' : 'offline',
    message: updated.healthMessage || result.message,
    checkedAt: updated.healthCheckedAt || checkedAt,
  }
}

async function probeMediaSource(
  deps: Deps,
  record: MediaSourceRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  try {
    const target = targetFor(
      deps,
      record.kind,
      record.kind,
      resolveMediaSourceMode(record),
      record.credentials,
      record.options.language || DEFAULT_METADATA_LANGUAGE,
    )
    if (record.kind === 'musicbrainz') await deps.musicProvider.probe(target)
    else if (record.kind === 'openlibrary') await deps.bookProvider.probe(target)
    else await deps.mediaProvider.probe(target)
    return { status: 'online', message: 'Connection check succeeded.' }
  } catch (error) {
    return {
      status: 'offline',
      message: error instanceof Error ? error.message : 'Connection check failed.',
    }
  }
}

export function resolveMediaSourceMode(record: Pick<MediaSourceRecord, 'options' | 'credentials'>): MediaSourceMode {
  return resolveModeFromMaps(record.options, record.credentials)
}

function resolveModeFromMaps(options: Record<string, string>, credentials: Record<string, string>): MediaSourceMode {
  if (options.mode === 'managed' || options.mode === 'custom') return options.mode
  if (credentials.apiKey?.trim()) return 'custom'
  return 'managed'
}

function normalizeCreateInput(input: MediaSourceInput): MediaSourceInput {
  const options = { ...input.options }
  const mode = input.mode ?? resolveModeFromMaps(options, input.credentials)
  options.mode = mode
  return {
    ...input,
    mode,
    options,
  }
}

function toSummary(record: MediaSourceRecord): MediaSourceSummary {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    mode: resolveMediaSourceMode(record),
    enabled: record.enabled,
    healthStatus: record.healthStatus,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toDetails(record: MediaSourceRecord): MediaSourceDetails {
  return {
    ...toSummary(record),
    credentials: record.credentials,
    options: record.options,
  }
}
