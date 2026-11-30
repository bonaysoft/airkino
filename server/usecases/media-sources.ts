import { patchStringMap } from '@server/domain/connection-patch'
import type {
  AppRuntimeConfig,
  ConnectionPatch,
  MediaSourceDetails,
  MediaSourceHealth,
  MediaSourceInput,
  MediaSourceMode,
  MediaSourceSummary,
} from '@shared/types'
import type { Deps } from './deps'
import { type ActiveMediaSource, type MediaSourceRecord, StaleWriteError } from './ports'
import { ResourceUnavailableError } from './resource-errors'

export const TMDB_DIRECT_API_BASE = 'https://api.themoviedb.org/3'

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

export async function getActiveTmdbSource(deps: Deps, requestedLanguage?: string): Promise<ActiveMediaSource> {
  const record = await deps.mediaSourcesRepo.findEnabled('tmdb')
  if (!record) {
    if (deps.tmdbManagedBaseUrl) {
      return {
        mode: 'managed',
        baseUrl: deps.tmdbManagedBaseUrl,
        language: requestedLanguage || 'zh-CN',
      }
    }
    throw new ResourceUnavailableError('TMDB media source is not configured.')
  }

  const mode = resolveMediaSourceMode(record)
  const language = requestedLanguage || record.options.language || 'zh-CN'

  if (mode === 'managed') {
    if (!deps.tmdbManagedBaseUrl) {
      throw new ResourceUnavailableError(
        'Managed TMDB source is not available yet. Switch to custom mode with your own TMDB API key.',
      )
    }
    return {
      mode: 'managed',
      baseUrl: deps.tmdbManagedBaseUrl,
      language,
    }
  }

  const apiKey = record.credentials.apiKey?.trim()
  if (!apiKey) throw new ResourceUnavailableError('TMDB API key is missing.')

  return {
    mode: 'custom',
    baseUrl: TMDB_DIRECT_API_BASE,
    apiKey,
    language,
  }
}

export async function getAppRuntimeConfig(deps: Deps): Promise<AppRuntimeConfig> {
  const record = await deps.mediaSourcesRepo.findEnabled('tmdb')
  const managedAvailable = Boolean(deps.tmdbManagedBaseUrl)

  if (!record) {
    return {
      tmdb: {
        mode: 'managed',
        managedAvailable,
        configured: managedAvailable,
        language: 'zh-CN',
      },
    }
  }

  const mode = resolveMediaSourceMode(record)
  const configured = mode === 'managed' ? managedAvailable : Boolean(record.credentials.apiKey?.trim())
  return {
    tmdb: {
      mode,
      managedAvailable,
      configured,
      language: record.options.language || 'zh-CN',
    },
  }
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
    const mode = resolveMediaSourceMode(record)
    await deps.mediaProvider.probe({
      mode,
      baseUrl: mode === 'managed' ? (deps.tmdbManagedBaseUrl ?? '') : TMDB_DIRECT_API_BASE,
      apiKey: mode === 'custom' ? record.credentials.apiKey?.trim() || undefined : undefined,
    })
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
