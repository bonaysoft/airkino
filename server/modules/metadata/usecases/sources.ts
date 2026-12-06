import { ResourceUnavailableError, StaleWriteError } from '@server/kernel/errors'
import type { UserSettings } from '@server/modules/identity'
import type { SiteSettings } from '@server/modules/platform'
import type { ConnectionPatch } from '@shared/types/common'
import {
  type AppRuntimeConfig,
  DEFAULT_METADATA_LANGUAGE,
  type MediaSourceConnection,
  type MediaSourceDetails,
  type MediaSourceHealth,
  type MediaSourceInput,
  type MediaSourceKind,
  type MediaSourceSummary,
  type MetadataPreferences,
  type TmdbRuntimeConfig,
} from '@shared/types/metadata'
import { patchStringMap } from '../domain/connection-patch'
import type {
  MediaSourceRecord,
  Metadata,
  MetadataProviderId,
  MetadataReadOptions,
  MusicSourceTargets,
  SourceTarget,
} from '../ports'

/** What reading and changing the primary sources needs. */
export type SourceDeps = Pick<Metadata, 'mediaSourcesRepo' | 'metadataCloud'> & {
  siteSettings: SiteSettings
  userSettings: UserSettings
}

/** Checking a source's connection also reads the provider itself. */
type ProbeDeps = SourceDeps & Pick<Metadata, 'mediaProvider' | 'musicProvider' | 'bookProvider'>

export const TMDB_DIRECT_API_BASE = 'https://api.themoviedb.org/3'
export const MUSICBRAINZ_DIRECT_API_BASE = 'https://musicbrainz.org/ws/2'
export const OPEN_LIBRARY_DIRECT_BASE = 'https://openlibrary.org'

export async function listMediaSources(deps: SourceDeps): Promise<MediaSourceSummary[]> {
  return (await deps.mediaSourcesRepo.list()).map(toSummary)
}

export async function getMediaSource(deps: SourceDeps, id: string): Promise<MediaSourceDetails | null> {
  const record = await deps.mediaSourcesRepo.get(id)
  return record ? toDetails(record) : null
}

export async function getMediaSourceHealth(deps: SourceDeps, id: string): Promise<MediaSourceHealth | null> {
  const record = await deps.mediaSourcesRepo.get(id)
  return record
    ? { status: record.healthStatus, message: record.healthMessage, checkedAt: record.healthCheckedAt }
    : null
}

export async function createMediaSource(deps: SourceDeps, input: MediaSourceInput): Promise<MediaSourceSummary> {
  const normalized = normalizeCreateInput(input)
  return toSummary(await deps.mediaSourcesRepo.create(normalized))
}

export async function updateMediaSource(
  deps: SourceDeps,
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

export async function deleteMediaSource(deps: SourceDeps, id: string): Promise<boolean> {
  const current = await deps.mediaSourcesRepo.get(id)
  if (!current) return false
  const deleted = await deps.mediaSourcesRepo.delete(id, current.updatedAt)
  if (!deleted && (await deps.mediaSourcesRepo.get(id))) throw new StaleWriteError()
  return deleted
}

type SourceProviderId = Extract<MetadataProviderId, 'tmdb' | 'musicbrainz' | 'openlibrary'>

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
  deps: SourceDeps,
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
  const configured = record && resolveMediaSourceConnection(record)
  const proxy = configured === 'direct' ? undefined : await proxyBaseUrl(deps, kind, options)
  const connection = configured ?? defaultConnection(kind, Boolean(proxy))
  const target = targetFor(kind, connection, record?.credentials ?? {}, language, proxy)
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

export async function resolveMusicLanguage(deps: SourceDeps, userId?: string): Promise<string> {
  const [record, preferences, memberLanguage] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled('musicbrainz'),
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  const language = displayLanguage(memberLanguage, preferences, undefined, record?.options.language)
  return language === 'original' ? DEFAULT_METADATA_LANGUAGE : language
}

function readMemberLanguage(deps: SourceDeps, userId: string): Promise<string | null> {
  return deps.userSettings.get(userId, 'metadata_language')
}

/** The instance's metadata preferences; null until an administrator saves them. */
function readMetadataPreferences(deps: SourceDeps): Promise<MetadataPreferences | null> {
  return deps.siteSettings.get('metadata_preferences')
}

export async function resolveMusicTargets(
  deps: SourceDeps,
  options?: MetadataReadOptions,
): Promise<MusicSourceTargets> {
  return { musicbrainz: await resolveSourceTarget(deps, 'musicbrainz', undefined, options) }
}

function defaultConnection(kind: MediaSourceKind, proxyAvailable: boolean): MediaSourceConnection {
  return proxyAvailable || NEEDS_CREDENTIALS[kind] ? 'proxy' : 'direct'
}

function targetFor(
  kind: MediaSourceKind,
  connection: MediaSourceConnection,
  credentials: Record<string, string>,
  language: string,
  proxy?: string,
): SourceTarget {
  if (connection === 'proxy') {
    if (!proxy) {
      throw new ResourceUnavailableError(
        `The proxy ${PROVIDER_NAMES[kind]} source is not available. Switch it to your own configuration.`,
      )
    }
    return { baseUrl: proxy, language }
  }
  if (!NEEDS_CREDENTIALS[kind]) return { baseUrl: DIRECT_API_BASE[kind], language }
  const apiKey = credentials.apiKey?.trim()
  if (!apiKey) throw new ResourceUnavailableError(`${PROVIDER_NAMES[kind]} API key is missing.`)
  return { baseUrl: DIRECT_API_BASE[kind], auth: { apiKey }, language }
}

async function proxyBaseUrl(deps: SourceDeps, kind: MediaSourceKind, options?: MetadataReadOptions) {
  const cloud = deps.metadataCloud
  if (!cloud || !(await cloud.providers(options)).includes(kind)) return undefined
  return cloud.baseUrl(kind)
}

async function isProxyAvailable(
  deps: SourceDeps,
  kind: MediaSourceKind,
  options?: MetadataReadOptions,
): Promise<boolean> {
  return Boolean(await proxyBaseUrl(deps, kind, options))
}

export async function getAppRuntimeConfig(deps: SourceDeps): Promise<AppRuntimeConfig> {
  const [tmdb, musicbrainz, openlibrary] = await Promise.all([
    runtimeConfigFor(deps, 'tmdb'),
    runtimeConfigFor(deps, 'musicbrainz'),
    runtimeConfigFor(deps, 'openlibrary'),
  ])
  const { language: _musicLanguage, ...music } = musicbrainz
  const { language: _bookLanguage, ...books } = openlibrary
  return {
    tmdb,
    musicbrainz: music,
    openlibrary: books,
  }
}

async function runtimeConfigFor(deps: SourceDeps, kind: MediaSourceKind): Promise<TmdbRuntimeConfig> {
  const [record, proxyAvailable] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    isProxyAvailable(deps, kind),
  ])
  const language = record?.options.language || DEFAULT_METADATA_LANGUAGE
  const connection = record ? resolveMediaSourceConnection(record) : defaultConnection(kind, proxyAvailable)
  const configured =
    connection === 'proxy' ? proxyAvailable : !NEEDS_CREDENTIALS[kind] || Boolean(record?.credentials.apiKey?.trim())
  return { connection, proxyAvailable, configured, language }
}

export async function checkMediaSourceHealth(deps: ProbeDeps, id: string): Promise<MediaSourceHealth | null> {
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
  deps: ProbeDeps,
  record: MediaSourceRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  try {
    const connection = resolveMediaSourceConnection(record)
    const target = targetFor(
      record.kind,
      connection,
      record.credentials,
      record.options.language || DEFAULT_METADATA_LANGUAGE,
      connection === 'proxy' ? await proxyBaseUrl(deps, record.kind) : undefined,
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
    options: Object.fromEntries(Object.entries(record.options).filter(([key]) => key !== 'mode')),
  }
}
