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
} from '@shared/types/metadata'
import { patchStringMap } from '../domain/connection-patch'
import type { MediaSourceRecord, Metadata, MetadataReadOptions, SourceTarget } from '../ports'

export type SourceDeps = Pick<Metadata, 'mediaSourcesRepo' | 'metadataCloud'> & {
  siteSettings: SiteSettings
  userSettings: UserSettings
}

type ProbeDeps = SourceDeps & Pick<Metadata, 'mediaProvider'>

export const TMDB_DIRECT_API_BASE = 'https://api.themoviedb.org/3'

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

export type ReaderLanguage = string | { userId?: string; language?: string }

export async function resolveSourceTarget(
  deps: SourceDeps,
  kind: MediaSourceKind,
  reader?: ReaderLanguage,
  options?: MetadataReadOptions,
): Promise<SourceTarget> {
  const { userId, language: interfaceLanguage } = typeof reader === 'string' ? { language: reader } : (reader ?? {})
  const [record, preferences, memberLanguage] = await Promise.all([
    deps.mediaSourcesRepo.findEnabled(kind),
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  const wanted = displayLanguage(memberLanguage, preferences, interfaceLanguage, record?.options.language)
  const original = wanted === 'original'
  const language = original ? DEFAULT_METADATA_LANGUAGE : wanted
  const configured = record && resolveMediaSourceConnection(record)
  const proxy = configured === 'direct' ? undefined : await proxyBaseUrl(deps, kind, options)
  const connection = configured ?? 'proxy'
  const target = targetFor(connection, record?.credentials ?? {}, language, proxy)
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
  const [preferences, memberLanguage] = await Promise.all([
    readMetadataPreferences(deps),
    userId ? readMemberLanguage(deps, userId) : null,
  ])
  const language = displayLanguage(memberLanguage, preferences)
  return language === 'original' ? DEFAULT_METADATA_LANGUAGE : language
}

function readMemberLanguage(deps: SourceDeps, userId: string): Promise<string | null> {
  return deps.userSettings.get(userId, 'metadata_language')
}

function readMetadataPreferences(deps: SourceDeps): Promise<MetadataPreferences | null> {
  return deps.siteSettings.get('metadata_preferences')
}

function targetFor(
  connection: MediaSourceConnection,
  credentials: Record<string, string>,
  language: string,
  proxy?: string,
): SourceTarget {
  if (connection === 'proxy') {
    if (!proxy) {
      throw new ResourceUnavailableError(`The proxy TMDB source is not available. Switch it to your own configuration.`)
    }
    return { baseUrl: proxy, language }
  }
  const apiKey = credentials.apiKey?.trim()
  if (!apiKey) throw new ResourceUnavailableError(`TMDB API key is missing.`)
  return { baseUrl: TMDB_DIRECT_API_BASE, auth: { apiKey }, language }
}

async function proxyBaseUrl(deps: SourceDeps, kind: MediaSourceKind, options?: MetadataReadOptions) {
  const cloud = deps.metadataCloud
  if (!cloud || !(await cloud.providers(options)).includes(kind)) return undefined
  return cloud.baseUrl(kind)
}

export async function getAppRuntimeConfig(deps: SourceDeps): Promise<AppRuntimeConfig> {
  const [record, proxy] = await Promise.all([deps.mediaSourcesRepo.findEnabled('tmdb'), proxyBaseUrl(deps, 'tmdb')])
  const proxyAvailable = Boolean(proxy)
  const language = record?.options.language || DEFAULT_METADATA_LANGUAGE
  const connection = record ? resolveMediaSourceConnection(record) : 'proxy'
  const configured = connection === 'proxy' ? proxyAvailable : Boolean(record?.credentials.apiKey?.trim())
  return { tmdb: { connection, proxyAvailable, configured, language } }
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
      connection,
      record.credentials,
      record.options.language || DEFAULT_METADATA_LANGUAGE,
      connection === 'proxy' ? await proxyBaseUrl(deps, record.kind) : undefined,
    )
    await deps.mediaProvider.probe(target)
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
