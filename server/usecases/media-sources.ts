import { patchStringMap } from '@server/domain/connection-patch'
import {
  type AppRuntimeConfig,
  type ConnectionPatch,
  DEFAULT_METADATA_LANGUAGE,
  type MediaSourceConnection,
  type MediaSourceDetails,
  type MediaSourceHealth,
  type MediaSourceInput,
  type MediaSourceKind,
  type MediaSourceSummary,
  type MetadataPreferences,
  type TmdbRuntimeConfig,
} from '@shared/types'
import type { Deps } from './deps'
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
  const resolvedConnection = input.connection ?? resolveConnectionFromMaps(options, credentials)
  options.connection = resolvedConnection

  const merged: MediaSourceInput = {
    description: input.description === null ? undefined : (input.description ?? current.description ?? undefined),
    kind: input.kind ?? current.kind,
    connection: resolvedConnection,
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

/** The providers governed by the primary source settings. */
type SourceProviderId = Extract<MetadataProviderId, 'tmdb' | 'musicbrainz' | 'openlibrary'>

const SOURCE_PROVIDERS: Record<MediaSourceKind, readonly SourceProviderId[]> = {
  tmdb: ['tmdb'],
  musicbrainz: ['musicbrainz'],
  openlibrary: ['openlibrary'],
}

const DIRECT_API_BASE: Record<SourceProviderId, string> = {
  tmdb: TMDB_DIRECT_API_BASE,
  musicbrainz: MUSICBRAINZ_DIRECT_API_BASE,
  openlibrary: OPEN_LIBRARY_DIRECT_BASE,
}

/** Providers that need the admin's own credentials when read directly. */
const NEEDS_CREDENTIALS: Record<MediaSourceKind, boolean> = { tmdb: true, musicbrainz: false, openlibrary: false }

const PROVIDER_NAMES: Record<MediaSourceKind, string> = {
  tmdb: 'TMDB',
  musicbrainz: 'MusicBrainz',
  openlibrary: 'Open Library',
}

/**
 * Who titles are read for: the reader's interface language, and, for a signed-in member, their
 * id, so their own display language can be looked up. A bare string is the interface language.
 */
export type ReaderLanguage = string | { userId?: string; language?: string }

/** Resolve the mirror or upstream for raw provider requests. */
export async function resolveSourceTarget(
  deps: Deps,
  kind: SourceProviderId,
  reader?: ReaderLanguage,
  options?: MetadataReadOptions,
): Promise<SourceTarget> {
  const { userId, language: interfaceLanguage } = typeof reader === 'string' ? { language: reader } : (reader ?? {})
  const [record, preferences, memberLanguage] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  // A member's own choice, then the instance's default (Admin › Metadata › Preferences), then
  // the language the member reads the interface in.
  const wanted = displayLanguage(memberLanguage, preferences, interfaceLanguage, record?.options.language)
  const original = wanted === 'original'
  const language = original ? DEFAULT_METADATA_LANGUAGE : wanted
  const connection = record ? resolveMediaSourceConnection(record) : await defaultConnection(deps, kind, options)
  const target = targetFor(deps, kind, connection, record?.credentials ?? {}, language)
  if (preferences && !preferences.localizedArtwork) target.localizedArtwork = false
  if (original) target.originalLanguage = true
  if (options?.signal) target.signal = options.signal
  return target
}

function displayLanguage(
  memberLanguage: string | null,
  preferences: MetadataPreferences | null,
  interfaceLanguage?: string,
  sourceLanguage?: string,
): string {
  return memberLanguage || preferences?.language || interfaceLanguage || sourceLanguage || DEFAULT_METADATA_LANGUAGE
}

export async function resolveMusicLanguage(deps: Deps, userId?: string): Promise<string> {
  const [record, preferences, memberLanguage] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled('musicbrainz'),
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  const language = displayLanguage(memberLanguage, preferences, undefined, record?.options.language)
  return language === 'original' ? DEFAULT_METADATA_LANGUAGE : language
}

async function readMemberLanguage(deps: Deps, userId: string): Promise<string | null> {
  return (await deps.metadataSettingsRepo?.getMemberLanguage(userId)) ?? null
}

/** The instance's metadata preferences; null when this deployment keeps none (tests, older stores). */
async function readMetadataPreferences(deps: Deps): Promise<MetadataPreferences | null> {
  return (await deps.metadataSettingsRepo?.getPreferences()) ?? null
}

export async function resolveMusicTargets(deps: Deps, options?: MetadataReadOptions): Promise<MusicSourceTargets> {
  return { musicbrainz: await resolveSourceTarget(deps, 'musicbrainz', undefined, options) }
}

async function defaultConnection(
  deps: Deps,
  kind: MediaSourceKind,
  options?: MetadataReadOptions,
): Promise<MediaSourceConnection> {
  if (NEEDS_CREDENTIALS[kind]) {
    if (SOURCE_PROVIDERS[kind].every((provider) => deps.metadataCloud?.baseUrl(provider))) return 'proxy'
    throw new ResourceUnavailableError(`${PROVIDER_NAMES[kind]} media source is not configured.`)
  }
  return (await isProxyAvailable(deps, kind, options)) ? 'proxy' : 'direct'
}

function targetFor(
  deps: Deps,
  kind: MediaSourceKind,
  connection: MediaSourceConnection,
  credentials: Record<string, string>,
  language: string,
): SourceTarget {
  if (connection === 'proxy') {
    const baseUrl = deps.metadataCloud?.baseUrl(kind)
    if (!baseUrl) {
      throw new ResourceUnavailableError(
        `The proxy ${PROVIDER_NAMES[kind]} source is not available. Switch it to your own configuration.`,
      )
    }
    return { baseUrl, language }
  }
  if (!NEEDS_CREDENTIALS[kind]) return { baseUrl: DIRECT_API_BASE[kind], language }
  const apiKey = credentials.apiKey?.trim()
  if (!apiKey) throw new ResourceUnavailableError(`${PROVIDER_NAMES[kind]} API key is missing.`)
  return { baseUrl: DIRECT_API_BASE[kind], auth: { apiKey }, language }
}

/** AirMeta mirrors every provider this source kind governs. */
async function isProxyAvailable(deps: Deps, kind: MediaSourceKind, options?: MetadataReadOptions): Promise<boolean> {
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
  const [record, proxyAvailable] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    isProxyAvailable(deps, kind),
  ])
  const language = record?.options.language || DEFAULT_METADATA_LANGUAGE
  if (!record) {
    const connection = proxyAvailable || NEEDS_CREDENTIALS[kind] ? 'proxy' : 'direct'
    return { connection, proxyAvailable, configured: connection === 'direct' || proxyAvailable, language }
  }
  const connection = resolveMediaSourceConnection(record)
  const configured =
    connection === 'proxy'
      ? Boolean(deps.metadataCloud?.baseUrl(SOURCE_PROVIDERS[kind][0]))
      : !NEEDS_CREDENTIALS[kind] || Boolean(record.credentials.apiKey?.trim())
  return { connection, proxyAvailable, configured, language }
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
      resolveMediaSourceConnection(record),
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

export function resolveMediaSourceConnection(
  record: Pick<MediaSourceRecord, 'options' | 'credentials'>,
): MediaSourceConnection {
  return resolveConnectionFromMaps(record.options, record.credentials)
}

function resolveConnectionFromMaps(
  options: Record<string, string>,
  credentials: Record<string, string>,
): MediaSourceConnection {
  if (options.connection === 'proxy' || options.connection === 'direct') return options.connection
  if (credentials.apiKey?.trim()) return 'direct'
  return 'proxy'
}

function normalizeCreateInput(input: MediaSourceInput): MediaSourceInput {
  const options = { ...input.options }
  const connection = input.connection ?? resolveConnectionFromMaps(options, input.credentials)
  options.connection = connection
  return {
    ...input,
    connection,
    options,
  }
}

function toSummary(record: MediaSourceRecord): MediaSourceSummary {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    connection: resolveMediaSourceConnection(record),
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
