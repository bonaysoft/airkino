import { decryptConnectorPayload } from '@server/domain/connector-credentials'
import type { Env } from '@server/env'
import { buildMusicFileTags, type MusicFileTags, parseMusicFileTags } from '@server/music-tags'
import {
  buildMusicDownloadFilename,
  buildMusicDownloadSubdirectory,
  DEFAULT_MUSIC_DOWNLOAD_QUALITY,
  getAirkinoDownloadResourceDirectory,
} from '@shared/download-metadata'
import type { MusicDownloadQuality } from '@shared/types'
import { startDownloadTask } from './agent-dispatch'
import type { Deps } from './deps'
import { pickAutomaticDownloader, rerouteQueuedDownloads } from './download-routing'
import { musicPlatformCanDownload } from './music-platforms'
import {
  type OpenMusicSource,
  openMusicSourceById,
  openPlatformMusicSource,
  recordMusicSourceAnswer,
} from './music-sources'
import {
  type DownloadRecord,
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
    /** The problem type the API answers with. */
    public readonly problemType:
      | 'music-download-unavailable'
      | 'music-source-not-configured' = 'music-download-unavailable',
  ) {
    super(message)
    this.name = 'MusicDownloadError'
  }
}

/** The administrator has not set up a music source for the song's service, or it is off or signed out. */
export class MusicSourceNotConfiguredError extends MusicDownloadError {
  constructor(platform: string) {
    super(`No music source is set up for ${platform}.`, 409, 'music-source-not-configured')
    this.name = 'MusicSourceNotConfiguredError'
  }
}

/** A member's Download of a song of their synced playlist: fetched with the music source of its service. */
export async function resolveLocalMusicDownload(deps: Deps, env: Env, userId: string, mediaKey: string) {
  const candidate = await deps.musicCollectionsRepo.getTrackByMediaKey(mediaKey)
  const track = candidate ? await deps.musicCollectionsRepo.getLibraryTrack(userId, candidate.id) : null
  if (!track) throw new MusicDownloadError('Music track was not found in the library.', 404)
  if (!musicPlatformCanDownload(deps.musicPlatforms.get(track.provider))) {
    throw new MusicDownloadError('This music provider does not support direct downloads.', 400)
  }
  const source = await openPlatformMusicSource(deps, env, track.provider)
  if (!source) throw new MusicSourceNotConfiguredError(track.provider)
  try {
    const resource = await resolvePreferredTrackResource(source, track, DEFAULT_MUSIC_DOWNLOAD_QUALITY)
    await setTrackAvailability(deps, source, track.id, availableResult())
    return {
      resource,
      filename: buildMusicDownloadFilename(track, resource.extension),
      tags: buildMusicFileTags(track),
    }
  } catch (error) {
    await setTrackAvailability(deps, source, track.id, availabilityFromError(error))
    throw toResolutionError(error)
  }
}

/**
 * Starts downloading a music source's song for a request (ADR 0016): the song's best quality the
 * source serves is resolved first, so a song it cannot serve is refused here, then the download
 * goes to the first online downloader in the administrator's order and fetches the song from
 * Airkino with a one-day key. The same idempotency key returns the same download.
 */
export async function startSourceSongDownload(
  deps: Deps,
  env: Env,
  input: { userId: string; source: OpenMusicSource; track: MusicTrackRecord; idempotencyKey: string },
): Promise<DownloadRecord> {
  const { userId, source, track, idempotencyKey } = input
  const existing = await deps.downloadsRepo.findByIdempotency(userId, idempotencyKey)
  if (existing) return existing
  let resource: ResolvedMusicResource
  try {
    resource = await resolvePreferredTrackResource(source, track, DEFAULT_MUSIC_DOWNLOAD_QUALITY)
    await setTrackAvailability(deps, source, track.id, availableResult())
  } catch (error) {
    await setTrackAvailability(deps, source, track.id, availabilityFromError(error))
    throw error
  }
  const downloader = await pickAutomaticDownloader(deps, env.settings.downloaderOrder)
  const storage = await deps.storagesRepo?.getDefault()
  if (!storage) throw new MusicDownloadError('An enabled storage is required for downloads.', 409)
  const key = createAccessKey()
  const now = new Date()
  await deps.musicDownloadKeysRepo.create({
    id: crypto.randomUUID(),
    keyHash: await hashAccessKey(key),
    userId,
    musicSourceId: source.source.id,
    trackId: track.id,
    downloaderId: downloader.id,
    quality: resource.quality,
    resourceEncrypted: null,
    expiresAt: new Date(now.getTime() + MUSIC_DOWNLOAD_KEY_TTL_MS).toISOString(),
    revokedAt: null,
    createdAt: now.toISOString(),
  })
  const downloadUrl = new URL(`/api/music/tracks/${encodeURIComponent(track.id)}/content`, env.PUBLIC_APP_ORIGIN)
  downloadUrl.searchParams.set('key', key)
  const targetSubdirectory = buildMusicDownloadSubdirectory(track)
  const record: DownloadRecord = {
    id: crypto.randomUUID(),
    userId,
    idempotencyKey,
    requestHash: idempotencyKey,
    resourceRef: `music-track:${track.mediaKey}`,
    resourceKind: 'music_track',
    resourceKey: track.mediaKey,
    downloaderId: downloader.id,
    storageId: storage.id,
    infoHash: null,
    spec: {
      sourceType: 'http',
      uri: downloadUrl.toString(),
      title: buildMusicDownloadFilename(track, resource.extension),
      category: 'airkino:music',
      targetSubdirectory,
      targetFolder: [getAirkinoDownloadResourceDirectory('airkino:music'), targetSubdirectory]
        .filter(Boolean)
        .join('/'),
      tags: emptyDownloadTags(),
    },
    status: 'submitting',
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
    legacyDownloadRecordId: null,
    downloaderNodeId: null,
    queueReason: null,
    autoRouted: true,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    completedAt: null,
  }
  if (!(await deps.downloadsRepo.create(record))) {
    const raced = await deps.downloadsRepo.findByIdempotency(userId, idempotencyKey)
    if (raced) return raced
    throw new Error('The song download disappeared while it was created.')
  }
  const started = await startDownloadTask(deps, env, record, { downloader })
  if (started.status !== 'queued') return started
  const [moved] = await rerouteQueuedDownloads(deps, env, started.id)
  return moved ?? started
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
  if (!musicPlatformCanDownload(deps.musicPlatforms.get(track.provider))) {
    throw new MusicDownloadError('This music provider does not support direct downloads.', 400)
  }

  if (access.resourceEncrypted) {
    const stored = parseStoredMusicResource(
      await decryptConnectorPayload(env.connectorCredentialsSecret, access.resourceEncrypted),
      track,
    )
    return stored
  }

  const source = access.musicSourceId ? await openMusicSourceById(deps, env, access.musicSourceId) : null
  if (!source) throw new MusicSourceNotConfiguredError(track.provider)

  try {
    const resource = await resolveTrackResource(source, track, access.quality)
    await setTrackAvailability(deps, source, track.id, availableResult())
    return {
      resource,
      filename: buildMusicDownloadFilename(track, resource.extension),
      tags: buildMusicFileTags(track),
    }
  } catch (error) {
    await setTrackAvailability(deps, source, track.id, availabilityFromError(error))
    throw toResolutionError(error)
  }
}

/** Records the source's answer for the song, for every member; a lost sign-in marks the source. */
async function setTrackAvailability(
  deps: Deps,
  { source }: OpenMusicSource,
  trackId: string,
  availability: MusicTrackAvailabilityResult,
): Promise<void> {
  await deps.musicCollectionsRepo.setTrackAvailabilities(source.id, [
    { trackId, ...availability, checkedAt: new Date().toISOString() },
  ])
  await recordMusicSourceAnswer(deps, source, availability)
}

function availableResult(): MusicTrackAvailabilityResult {
  return { status: 'available', reason: null, providerCode: '200', providerDetails: {} }
}

function availabilityFromError(error: unknown): MusicTrackAvailabilityResult {
  if (error instanceof MusicResourceUnavailableError) return error.availability
  return { status: 'unknown', reason: 'provider_error', providerCode: null, providerDetails: {} }
}

function resolveTrackResource(
  { source, session }: OpenMusicSource,
  track: MusicTrackRecord,
  quality: MusicDownloadQuality,
): Promise<ResolvedMusicResource> {
  if (track.provider !== source.platform) throw new Error(`The ${source.platform} source cannot fetch this song.`)
  return session.resolve({ trackId: track.externalId, quality })
}

async function resolvePreferredTrackResource(
  source: OpenMusicSource,
  track: MusicTrackRecord,
  preferredQuality: MusicDownloadQuality,
  fallbackDelayMs = 0,
): Promise<ResolvedMusicResource> {
  let unavailable: MusicResourceUnavailableError | null = null
  const qualities = qualityFallbacks(preferredQuality)
  for (const [index, quality] of qualities.entries()) {
    try {
      return await resolveTrackResource(source, track, quality)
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
