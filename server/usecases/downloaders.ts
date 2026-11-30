import { patchStringMap } from '@server/domain/connection-patch'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type {
  ConnectionPatch,
  CreateDownloadInput,
  CreateDownloadResult,
  DownloaderDetails,
  DownloaderHealth,
  DownloaderInput,
  DownloaderSummary,
  DownloaderTokenCreated,
} from '@shared/types'
import type { Deps } from './deps'
import { hashSecret } from './identity'
import {
  type DownloaderRecord,
  DownloadSubmissionRejectedError,
  type ResolvedDownloadSource,
  StaleWriteError,
} from './ports'
import { ResourceConflictError, ResourceNotFoundError } from './resource-errors'

export async function listDownloaders(deps: Deps, userId: string): Promise<DownloaderSummary[]> {
  const records = await deps.downloadersRepo.list(userId)
  return records.map((record) => toSummary(deps, record))
}

export async function getDownloader(deps: Deps, userId: string, id: string): Promise<DownloaderDetails | null> {
  const record = await deps.downloadersRepo.get(userId, id)
  return record ? toDetails(deps, record) : null
}

export async function getDownloaderHealth(deps: Deps, userId: string, id: string): Promise<DownloaderHealth | null> {
  const record = await deps.downloadersRepo.get(userId, id)
  return record
    ? { status: record.healthStatus, message: record.healthMessage, checkedAt: record.healthCheckedAt }
    : null
}

export async function createDownloader(deps: Deps, userId: string, input: DownloaderInput): Promise<DownloaderSummary> {
  return toSummary(deps, await deps.downloadersRepo.create(userId, input))
}

export async function updateDownloader(
  deps: Deps,
  userId: string,
  id: string,
  input: ConnectionPatch<DownloaderInput>,
): Promise<DownloaderSummary | null> {
  const current = await deps.downloadersRepo.get(userId, id)
  if (!current) return null
  const merged: DownloaderInput = {
    description: input.description === null ? undefined : (input.description ?? current.description ?? undefined),
    kind: input.kind ?? current.kind,
    endpoint: input.endpoint ?? current.config.endpoint,
    credentials: patchStringMap(current.config.credentials, input.credentials),
    options: patchStringMap(current.config.options, input.options),
    enabled: input.enabled ?? current.enabled,
  }
  const record = await deps.downloadersRepo.update(userId, id, merged, current.updatedAt)
  if (!record) throw new StaleWriteError()
  return record ? toSummary(deps, record) : null
}

export async function deleteDownloader(deps: Deps, userId: string, id: string): Promise<boolean> {
  const current = await deps.downloadersRepo.get(userId, id)
  if (!current) return false
  const deleted = await deps.downloadersRepo.delete(userId, id, current.updatedAt)
  if (!deleted && (await deps.downloadersRepo.get(userId, id))) throw new StaleWriteError()
  return deleted
}

export async function submitDownload(
  deps: Deps,
  userId: string,
  input: CreateDownloadInput,
  idempotencyKey?: string,
): Promise<CreateDownloadResult> {
  const downloader = await deps.downloadersRepo.getEnabled(userId, input.downloaderId)
  if (!downloader) throw new DownloadSubmissionRejectedError('Downloader is not available.')
  const gateway = deps.downloaderGateways[downloader.kind]
  const resolvedInput = { ...input, ...(await resolveDownloadSource(deps, input)) }
  if (!gateway.supportedSourceTypes.includes(resolvedInput.sourceType)) {
    const source = resolvedInput.sourceType === 'http' ? 'HTTP file' : resolvedInput.sourceType.replace('_', ' ')
    throw new DownloadSubmissionRejectedError(`${downloader.kind} does not support ${source} downloads.`)
  }

  const submission = idempotencyKey
    ? await gateway.submit(downloader.config, resolvedInput, idempotencyKey)
    : await gateway.submit(downloader.config, resolvedInput)

  return {
    downloaderId: downloader.id,
    status: 'submitted',
    externalTaskId: submission.externalTaskId,
  }
}

export async function resolveDownloadSource(
  deps: Deps,
  input: ResolvedDownloadSource,
): Promise<ResolvedDownloadSource> {
  if (input.sourceType !== 'torrent_url') return input

  const records = await deps.indexersRepo.listEnabled()
  const matchingIndexers = records.filter((indexer) =>
    deps.indexerGateways[indexer.kind].matchesDownloadUrl(indexer.config, input.uri),
  )
  if (matchingIndexers.length === 0) return input

  for (const indexer of matchingIndexers) {
    const resolved = await deps.indexerGateways[indexer.kind].resolveDownloadSource(indexer.config, input.uri)
    if (resolved) return resolved
  }

  throw new DownloadSubmissionRejectedError('Prowlarr download URL could not be resolved.')
}

export async function checkDownloaderHealth(deps: Deps, userId: string, id: string): Promise<DownloaderHealth | null> {
  const downloader = await deps.downloadersRepo.get(userId, id)
  if (!downloader) return null

  const checkedAt = new Date().toISOString()
  const result = await probeDownloader(deps, downloader)
  const updated = await deps.downloadersRepo.setHealth(userId, id, { ...result, checkedAt })
  if (!updated) return null

  return {
    status: updated.healthStatus === 'online' ? 'online' : 'offline',
    message: updated.healthMessage || result.message,
    checkedAt: updated.healthCheckedAt || checkedAt,
  }
}

async function probeDownloader(
  deps: Deps,
  downloader: DownloaderRecord,
): Promise<{ status: 'online' | 'offline'; message: string }> {
  if (downloader.kind === 'zme_agent') {
    if (!deps.downloaderHub) {
      return { status: 'offline', message: 'Downloader hub is not configured.' }
    }
    try {
      const hubStatus = await deps.downloaderHub.getStatus(downloader.id)
      if (hubStatus.online) {
        const version = hubStatus.agentVersion ? ` (${hubStatus.agentVersion})` : ''
        return { status: 'online', message: `Agent connected${version}.` }
      }
      return { status: 'offline', message: 'No agent connected.' }
    } catch (error) {
      return {
        status: 'offline',
        message: error instanceof Error ? error.message : 'Agent hub check failed.',
      }
    }
  }
  try {
    await deps.downloaderGateways[downloader.kind].probe(downloader.config)
    return { status: 'online', message: 'Connection check succeeded.' }
  } catch (error) {
    return {
      status: 'offline',
      message: error instanceof Error ? error.message : 'Connection check failed.',
    }
  }
}

export async function issueDownloaderToken(
  deps: Deps,
  userId: string,
  downloaderId: string,
  origin: string,
): Promise<DownloaderTokenCreated> {
  const current = await deps.downloadersRepo.get(userId, downloaderId)
  if (!current) throw new ResourceNotFoundError('Downloader not found.')
  if (current.kind !== 'zme_agent') {
    throw new ResourceConflictError('Tokens can only be issued for zme_agent downloaders.')
  }
  const token = `zme_agt_${randomBase64Url(32)}`
  const tokenPrefix = token.slice(0, 14)
  const tokenHash = await hashSecret(token)
  const now = new Date().toISOString()
  const updated = await deps.downloadersRepo.update(
    userId,
    downloaderId,
    {
      description: current.description ?? undefined,
      kind: current.kind,
      endpoint: current.config.endpoint,
      credentials: {
        ...current.config.credentials,
        tokenHash,
        tokenPrefix,
        tokenIssuedAt: now,
      },
      options: current.config.options,
      enabled: current.enabled,
    },
    current.updatedAt,
  )
  if (!updated) throw new StaleWriteError()

  const wsOrigin = origin.replace(/^http:/u, 'ws:').replace(/^https:/u, 'wss:')
  return {
    id: generateUuidV7(),
    downloaderId,
    token,
    tokenPrefix,
    sessionUrl: `${wsOrigin}/api/downloaders/${downloaderId}/session`,
    createdAt: now,
  }
}

export async function authenticateDownloaderSession(
  deps: Deps,
  downloaderId: string,
  bearerToken: string,
): Promise<{ downloaderId: string; userId: string } | null> {
  const token = bearerToken.trim()
  if (!token) return null
  const record = await deps.downloadersRepo.getById?.(downloaderId)
  if (!record?.userId || record.kind !== 'zme_agent' || !record.enabled) return null
  const storedHash = record.config.credentials.tokenHash
  if (!storedHash) return null
  const providedHash = await hashSecret(token)
  if (!timingSafeEqualHex(storedHash, providedHash)) return null
  return { downloaderId: record.id, userId: record.userId }
}

function randomBase64Url(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('=', '').replaceAll('+', '-').replaceAll('/', '_')
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

function toSummary(deps: Deps, record: DownloaderRecord): DownloaderSummary {
  return {
    id: record.id,
    description: record.description,
    kind: record.kind,
    supportedSourceTypes: [...deps.downloaderGateways[record.kind].supportedSourceTypes],
    endpoint: record.config.endpoint,
    enabled: record.enabled,
    healthStatus: record.healthStatus,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function toDetails(deps: Deps, record: DownloaderRecord): DownloaderDetails {
  return {
    ...toSummary(deps, record),
    configuredCredentials: Object.keys(record.config.credentials).sort(),
    options: record.config.options,
  }
}
