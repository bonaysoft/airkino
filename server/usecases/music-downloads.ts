import { decryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { buildMusicFileTags, type MusicFileTags, parseMusicFileTags } from '@server/music-tags'
import {
  buildMusicDownloadFilename,
  buildMusicDownloadSubdirectory,
  DEFAULT_MUSIC_DOWNLOAD_QUALITY,
  getZmeDownloadResourceDirectory,
} from '@shared/download-metadata'
import type { CreateDownloadResult, MusicDownloadQuality, MusicTrackDownloadInput } from '@shared/types'
import type { Deps } from './deps'
import { submitDownload } from './downloaders'
import { musicLaneKey } from './media-subscriptions'
import {
  type ConnectorRecord,
  type DownloadRecord,
  type DownloadRecordRecord,
  MusicResourceUnavailableError,
  type MusicTrackAvailabilityResult,
  type MusicTrackRecord,
  type ResolvedMusicResource,
} from './ports'

const MUSIC_DOWNLOAD_KEY_TTL_MS = 24 * 60 * 60 * 1000
export class MusicDownloadError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 401 | 404 | 409 | 410 | 502,
  ) {
    super(message)
    this.name = 'MusicDownloadError'
  }
}

async function getLocalMusicTrack(deps: Deps, userId: string, mediaKey: string) {
  const candidate = await deps.musicCollectionsRepo.getTrackByMediaKey(mediaKey)
  const track = candidate ? await deps.musicCollectionsRepo.getLibraryTrack(userId, candidate.id) : null
  if (!track) throw new MusicDownloadError('Music track was not found in the library.', 404)
  const module = deps.musicConnectors.get(track.provider)
  if (!module?.definition.capabilities.includes('music.tracks.download')) {
    throw new MusicDownloadError('This music provider does not support direct downloads.', 400)
  }
  const connector = await deps.connectorsRepo.findByKind(userId, track.provider)
  if (!connector?.enabled || connector.status !== 'connected' || !connector.credentialsEncrypted) {
    throw new MusicDownloadError('The music connector is not available.', 409)
  }
  return { track, connector }
}

export async function resolveLocalMusicDownload(deps: Deps, env: Env, userId: string, mediaKey: string) {
  const { track, connector } = await getLocalMusicTrack(deps, userId, mediaKey)
  try {
    const resource = await resolvePreferredTrackResource(deps, env, track, connector, DEFAULT_MUSIC_DOWNLOAD_QUALITY)
    await setTrackAvailability(deps, userId, connector.id, track.id, availableResult())
    return {
      resource,
      filename: buildMusicDownloadFilename(track, resource.extension),
      tags: buildMusicFileTags(track),
    }
  } catch (error) {
    await setTrackAvailability(deps, userId, connector.id, track.id, availabilityFromError(error))
    throw toResolutionError(error)
  }
}

export async function submitMusicTrackDownload(
  deps: Deps,
  userId: string,
  trackId: string,
  input: MusicTrackDownloadInput,
  downloadId?: string,
): Promise<CreateDownloadResult> {
  const track = await deps.musicCollectionsRepo.getLibraryTrack(userId, trackId, input.releaseId)
  if (!track) throw new MusicDownloadError('Music track was not found in the library.', 404)
  const module = deps.musicConnectors.get(track.provider)
  if (!module?.definition.capabilities.includes('music.tracks.download')) {
    throw new MusicDownloadError('This music provider does not support direct downloads.', 400)
  }

  const connector = await deps.connectorsRepo.findByKind(userId, track.provider)
  if (!connector?.enabled || connector.status !== 'connected' || !connector.credentialsEncrypted) {
    throw new MusicDownloadError(`The ${track.provider} connector is not available.`, 409)
  }
  const downloader = await deps.downloadersRepo.getEnabled(userId, input.downloaderId)
  if (!downloader) throw new MusicDownloadError('Downloader is not available.', 404)
  if (!deps.downloaderGateways[downloader.kind].supportedSourceTypes.includes('http')) {
    throw new MusicDownloadError(`${downloader.kind} does not support HTTP file downloads.`, 400)
  }

  const now = new Date().toISOString()
  const laneKey = musicLaneKey(connector.id)
  const quality = input.quality ?? DEFAULT_MUSIC_DOWNLOAD_QUALITY
  let current = downloadId
    ? undefined
    : (await deps.downloadRecordsRepo.listByResourceKeys(userId, 'music_track', [track.mediaKey]))[0]
  let downloadRecordId: string | null = null

  if (!current) {
    const record: DownloadRecordRecord = {
      id: crypto.randomUUID(),
      userId,
      resourceKind: 'music_track',
      resourceKey: track.mediaKey,
      laneKey,
      generation: 1,
      downloaderId: input.downloaderId,
      config: { preferredQuality: quality, resolvedQuality: null, releaseId: track.release?.id ?? null, downloadId },
      status: 'queued',
      attemptCount: 0,
      externalTaskId: null,
      firstAcceptedAt: null,
      lastAcceptedAt: null,
      manualRequestedAt: now,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    }
    const created = await deps.downloadRecordsRepo.create(record)
    if (created) {
      downloadRecordId = record.id
    } else {
      current = (await deps.downloadRecordsRepo.listByResourceKeys(userId, 'music_track', [track.mediaKey]))[0]
      if (!current) throw new MusicDownloadError('Music download record disappeared while it was queued.', 409)
    }
  }

  if (current) {
    if (current.status === 'accepted' && !input.force) {
      throw new MusicDownloadError('This music track was already submitted. Choose download again to continue.', 409)
    }
    if (current.status === 'queued' || current.status === 'resolving' || current.status === 'submitting') {
      if (!current.manualRequestedAt) {
        await deps.downloadRecordsRepo.update(current.id, current.generation, {
          manualRequestedAt: now,
          updatedAt: now,
        })
      }
      downloadRecordId = current.id
    } else {
      const updated = await deps.downloadRecordsRepo.update(current.id, current.generation, {
        laneKey,
        generation: current.generation + 1,
        downloaderId: input.downloaderId,
        config: { preferredQuality: quality, resolvedQuality: null, releaseId: track.release?.id ?? null },
        status: 'queued',
        attemptCount: 0,
        externalTaskId: null,
        manualRequestedAt: now,
        errorMessage: null,
        updatedAt: now,
      })
      if (!updated) throw new MusicDownloadError('Music download record changed while it was queued.', 409)
      downloadRecordId = updated.id
    }
  }

  if (!downloadRecordId) throw new Error('Music download record was not queued.')
  await deps.downloadDispatchQueue.wake(laneKey)
  return { downloaderId: input.downloaderId, downloadRecordId, status: 'queued' }
}

export async function dispatchMusicDownloadRecord(
  deps: Deps,
  env: Env,
  record: DownloadRecordRecord,
  connectorId: string,
): Promise<void> {
  const track = await deps.musicCollectionsRepo.getTrackByMediaKey(record.resourceKey, record.config.releaseId)
  if (!track) throw new MusicDownloadError('Music track was not found.', 404)
  if (!record.downloaderId) throw new MusicDownloadError('Downloader is not available.', 404)
  const canonicalDownload = await ensureCanonicalDownload(deps, record, track)
  const connector = await deps.connectorsRepo.get(record.userId, connectorId)
  if (!connector?.enabled || connector.status !== 'connected' || !connector.credentialsEncrypted) {
    throw new MusicDownloadError(`The ${track.provider} connector is not available.`, 409)
  }

  let resource: ResolvedMusicResource
  try {
    resource = await resolvePreferredTrackResource(deps, env, track, connector, record.config.preferredQuality, 2_000)
    await setTrackAvailability(deps, record.userId, connector.id, track.id, availableResult())
  } catch (error) {
    await setTrackAvailability(deps, record.userId, connector.id, track.id, availabilityFromError(error))
    throw error
  }

  if (!(await deps.downloadRecordsRepo.isWanted(record.id))) {
    await deps.downloadRecordsRepo.update(record.id, record.generation, {
      status: 'canceled',
      errorMessage: null,
      updatedAt: new Date().toISOString(),
    })
    await deps.downloadsRepo.update(canonicalDownload.userId, canonicalDownload.id, canonicalDownload.updatedAt, {
      status: 'canceled',
      completedAt: new Date().toISOString(),
    })
    return
  }

  const key = createAccessKey()
  const now = new Date()
  const filename = buildMusicDownloadFilename(track, resource.extension)
  const access = {
    id: crypto.randomUUID(),
    keyHash: await hashAccessKey(key),
    userId: record.userId,
    connectorId: connector.id,
    trackId: track.id,
    downloaderId: record.downloaderId,
    quality: resource.quality,
    resourceEncrypted: null,
    expiresAt: new Date(now.getTime() + MUSIC_DOWNLOAD_KEY_TTL_MS).toISOString(),
    revokedAt: null,
    createdAt: now.toISOString(),
  }
  await deps.musicDownloadKeysRepo.create(access)
  await deps.downloadRecordsRepo.update(record.id, record.generation, {
    config: { ...record.config, resolvedQuality: resource.quality },
    status: 'submitting',
    updatedAt: now.toISOString(),
  })

  const downloadUrl = new URL(`/api/music/tracks/${encodeURIComponent(track.id)}/content`, env.PUBLIC_APP_ORIGIN)
  downloadUrl.searchParams.set('key', key)
  const targetSubdirectory = buildMusicDownloadSubdirectory(track)
  try {
    const result = await submitDownload(deps, record.userId, {
      downloaderId: record.downloaderId,
      sourceType: 'http',
      uri: downloadUrl.toString(),
      title: filename,
      category: 'zme:music',
      targetSubdirectory,
      tags: emptyDownloadTags(),
    })
    const acceptedAt = new Date().toISOString()
    await deps.downloadRecordsRepo.update(record.id, record.generation, {
      status: 'accepted',
      externalTaskId: result.externalTaskId ?? null,
      firstAcceptedAt: record.firstAcceptedAt ?? acceptedAt,
      lastAcceptedAt: acceptedAt,
      errorMessage: null,
      updatedAt: acceptedAt,
    })
    const download = await deps.downloadsRepo.get(canonicalDownload.userId, canonicalDownload.id)
    if (download) {
      const downloader = await deps.downloadersRepo.getEnabled(download.userId, download.downloaderId)
      const updated = await deps.downloadsRepo.update(download.userId, download.id, download.updatedAt, {
        status: 'submitted',
        externalTaskId: result.externalTaskId ?? null,
        spec: {
          sourceType: 'http',
          uri: downloadUrl.toString(),
          title: filename,
          category: 'zme:music',
          targetSubdirectory,
          targetFolder: [
            downloader?.config.options.targetFolder?.replace(/[\\/]+$/, ''),
            getZmeDownloadResourceDirectory('zme:music'),
            targetSubdirectory,
          ]
            .filter(Boolean)
            .join('/'),
          tags: emptyDownloadTags(),
        },
      })
      if (updated?.externalTaskId) {
        await deps.downloadReconciliationQueue?.enqueue({ userId: updated.userId, downloadId: updated.id }, 5)
      }
    }
  } catch (error) {
    await deps.musicDownloadKeysRepo.revoke(access.id, new Date().toISOString())
    throw error
  }
}

async function ensureCanonicalDownload(
  deps: Deps,
  record: DownloadRecordRecord,
  track: MusicTrackRecord,
): Promise<DownloadRecord> {
  const id = record.config.downloadId ?? record.id
  const existing = await deps.downloadsRepo.get(record.userId, id)
  if (existing) return existing
  if (!record.downloaderId) throw new MusicDownloadError('Downloader is not available.', 404)
  const download: DownloadRecord = {
    id,
    userId: record.userId,
    idempotencyKey: `dispatch:${record.id}`,
    requestHash: `dispatch:${record.id}`,
    resourceRef: `music-track:${track.mediaKey}`,
    resourceKind: 'music_track',
    resourceKey: track.mediaKey,
    downloaderId: record.downloaderId,
    storageId: null,
    infoHash: null,
    spec: {
      sourceType: 'http',
      uri: `internal:music-track:${track.id}`,
      title: track.title,
      category: 'zme:music',
      tags: emptyDownloadTags(),
    },
    status: 'resolving',
    stage: null,
    externalTaskId: null,
    downstreamStatus: null,
    downstreamRevision: null,
    downloadedBytes: 0,
    storageUploadedBytes: 0,
    totalBytes: null,
    downloadBps: 0,
    storageUploadBps: 0,
    resultObjectId: null,
    resultName: null,
    resultTargetFolder: null,
    error: null,
    suspensionCreatedAt: null,
    cancellationCreatedAt: null,
    legacyDownloadRecordId: record.id,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: null,
  }
  if (!(await deps.downloadsRepo.create(download))) {
    const raced = await deps.downloadsRepo.get(record.userId, id)
    if (raced) return raced
    throw new Error('Canonical download disappeared while it was created.')
  }
  return download
}

export async function resolveMusicTrackDownload(
  deps: Deps,
  env: Env,
  trackId: string,
  key: string,
): Promise<{ resource: ResolvedMusicResource; filename: string; tags: MusicFileTags }> {
  const access = await deps.musicDownloadKeysRepo.getByHash(await hashAccessKey(key))
  if (!access || access.trackId !== trackId || access.revokedAt) {
    throw new MusicDownloadError('Music download key is invalid.', 401)
  }
  if (Date.parse(access.expiresAt) <= Date.now()) {
    throw new MusicDownloadError('Music download key has expired.', 410)
  }

  const track = await deps.musicCollectionsRepo.getTrack(access.trackId)
  if (!track) throw new MusicDownloadError('Music track was not found.', 404)
  const module = deps.musicConnectors.get(track.provider)
  if (!module?.definition.capabilities.includes('music.tracks.download')) {
    throw new MusicDownloadError('This music provider does not support direct downloads.', 400)
  }

  if (access.resourceEncrypted) {
    const stored = parseStoredMusicResource(
      await decryptConnectorPayload(env.CONNECTOR_CREDENTIALS_SECRET, access.resourceEncrypted),
      track,
    )
    return stored
  }

  const connector = await deps.connectorsRepo.get(access.userId, access.connectorId)
  if (!connector?.enabled || connector.status !== 'connected' || !connector.credentialsEncrypted) {
    throw new MusicDownloadError(`The ${track.provider} connector is not available.`, 409)
  }

  try {
    const resource = await resolveTrackResource(deps, env, track, connector, access.quality)
    await setTrackAvailability(deps, access.userId, connector.id, track.id, availableResult())
    return {
      resource,
      filename: buildMusicDownloadFilename(track, resource.extension),
      tags: buildMusicFileTags(track),
    }
  } catch (error) {
    await setTrackAvailability(deps, access.userId, connector.id, track.id, availabilityFromError(error))
    throw toResolutionError(error)
  }
}

async function setTrackAvailability(
  deps: Deps,
  userId: string,
  connectorId: string,
  trackId: string,
  availability: MusicTrackAvailabilityResult,
): Promise<void> {
  await deps.musicCollectionsRepo.setTrackAvailabilities(userId, connectorId, [
    { trackId, ...availability, checkedAt: new Date().toISOString() },
  ])
}

function availableResult(): MusicTrackAvailabilityResult {
  return { status: 'available', reason: null, providerCode: '200', providerDetails: {} }
}

function availabilityFromError(error: unknown): MusicTrackAvailabilityResult {
  if (error instanceof MusicResourceUnavailableError) return error.availability
  return { status: 'unknown', reason: 'provider_error', providerCode: null, providerDetails: {} }
}

async function resolveTrackResource(
  deps: Deps,
  env: Env,
  track: MusicTrackRecord,
  connector: ConnectorRecord,
  quality: MusicDownloadQuality,
): Promise<ResolvedMusicResource> {
  if (!connector.credentialsEncrypted) throw new Error(`${connector.kind} connector has no credentials.`)
  const module = deps.musicConnectors.get(connector.kind)
  if (!module) throw new Error(`Unsupported music connector: ${connector.kind}.`)
  const credentials = await decryptConnectorPayload(env.CONNECTOR_CREDENTIALS_SECRET, connector.credentialsEncrypted)
  return module.open(credentials).resolve({
    trackId: track.externalId,
    quality,
  })
}

async function resolvePreferredTrackResource(
  deps: Deps,
  env: Env,
  track: MusicTrackRecord,
  connector: ConnectorRecord,
  preferredQuality: MusicDownloadQuality,
  fallbackDelayMs = 0,
): Promise<ResolvedMusicResource> {
  let unavailable: MusicResourceUnavailableError | null = null
  const qualities = qualityFallbacks(preferredQuality)
  for (const [index, quality] of qualities.entries()) {
    try {
      return await resolveTrackResource(deps, env, track, connector, quality)
    } catch (error) {
      if (!(error instanceof MusicResourceUnavailableError)) throw error
      unavailable = error
      if (fallbackDelayMs > 0 && index < qualities.length - 1) await delay(fallbackDelayMs)
    }
  }
  throw unavailable ?? new MusicResourceUnavailableError('The full track is not available for this account.')
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

function emptyDownloadTags(): string[] {
  return []
}

function parseResolvedMusicResource(value: unknown): ResolvedMusicResource {
  if (typeof value !== 'object' || value === null) throw new Error('Stored music resource is invalid.')
  const resource = value as Record<string, unknown>
  if (
    typeof resource.url !== 'string' ||
    typeof resource.headers !== 'object' ||
    resource.headers === null ||
    !['standard', 'exhigh', 'lossless', 'hires'].includes(String(resource.quality)) ||
    typeof resource.extension !== 'string'
  ) {
    throw new Error('Stored music resource is invalid.')
  }
  return value as ResolvedMusicResource
}

function parseStoredMusicResource(
  value: unknown,
  track: MusicTrackRecord,
): { resource: ResolvedMusicResource; filename: string; tags: MusicFileTags } {
  if (typeof value === 'object' && value !== null && 'resource' in value && 'filename' in value) {
    const stored = value as { resource: unknown; filename: unknown; tags?: unknown }
    if (typeof stored.filename !== 'string' || !stored.filename) throw new Error('Stored music filename is invalid.')
    const currentTags = buildMusicFileTags(track)
    const storedTags = stored.tags === undefined ? currentTags : parseMusicFileTags(stored.tags)
    return {
      resource: parseResolvedMusicResource(stored.resource),
      filename: stored.filename,
      tags: { ...storedTags, coverUrl: storedTags.coverUrl ?? currentTags.coverUrl },
    }
  }
  const resource = parseResolvedMusicResource(value)
  return {
    resource,
    filename: buildMusicDownloadFilename(track, resource.extension),
    tags: buildMusicFileTags(track),
  }
}

function qualityFallbacks(preferred: MusicDownloadQuality): MusicDownloadQuality[] {
  if (preferred === 'hires') return ['hires', 'lossless', 'exhigh', 'standard']
  if (preferred === 'lossless') return ['lossless', 'exhigh', 'standard']
  if (preferred === 'exhigh') return ['exhigh', 'standard']
  return ['standard']
}

function toResolutionError(error: unknown): MusicDownloadError {
  const message = error instanceof Error ? error.message : 'Music resource resolution failed.'
  return new MusicDownloadError(message, error instanceof MusicResourceUnavailableError ? 409 : 502)
}

function createAccessKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

async function hashAccessKey(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
