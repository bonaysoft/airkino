import { ConnectorCredentialsUnreadableError } from '@server/domain/connector-credentials'
import { chooseBestMatch } from '@server/domain/douban-match'
import type { Env } from '@server/env'
import { buildTmdbMediaKey, parseTmdbMediaKey } from '@shared/media-key'
import {
  type ConnectorSummary,
  type ConnectorSyncJobSummary,
  type ConnectorSyncResult,
  type DoubanConnectorInput,
  IMPORT_POLICIES,
  type ImportPolicy,
  type LibraryImportSyncResult,
  type MediaSearchItem,
  type MusicCollectionSummary,
  type MusicPlaylistSyncResult,
} from '@shared/types'
import type { Deps } from './deps'
import { hashSecret } from './identity'
import { applyImport, type ImportedTitle } from './imports'
import { resolveSourceTarget } from './media-sources'
import { evaluateMusicCollectionSubscription } from './media-subscriptions'
import { metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import { claimMetadataRead } from './metadata-read-lease'
import { getMusicPlatform, musicPlatformConnectorDefinition } from './music-platforms'
import { openPublicMusicSession, refreshMusicSourceAvailability } from './music-sources'
import {
  type ConnectorRecord,
  type ConnectorSyncJobRecord,
  type ImportedLibraryEntry,
  type ImportedMusicTrack,
  type MusicPlatform,
  type MusicPlatformSession,
  type MusicReleaseMetadata,
  type SourceTarget,
  StaleWriteError,
} from './ports'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from './resource-errors'
import { syncTraktConnector } from './trakt'

const CONNECTOR_DEFINITIONS = {
  douban: { authModes: ['profile'], capabilities: ['library.import'] },
  trakt: { authModes: ['device'], capabilities: ['library.import'] },
} as const

/** Film and series importers: they take a request policy, music connectors do not. */
const FILM_CONNECTORS = new Set(['douban', 'trakt'])

/** What a film connector does with newly added titles; only saving them until the member chooses. */
export function connectorPolicy(record: Pick<ConnectorRecord, 'kind' | 'settings'>): ImportPolicy | null {
  if (!FILM_CONNECTORS.has(record.kind)) return null
  const value = record.settings.requestPolicy
  return (IMPORT_POLICIES as readonly string[]).includes(value ?? '') ? (value as ImportPolicy) : 'save'
}
const MUSIC_RELEASE_METADATA_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DOUBAN_MISS_TTL_MS = 30 * 24 * 60 * 60 * 1000
const DOUBAN_MATCH_BUDGET = 50
const CONNECTOR_SYNC_LEASE_MS = 5 * 60_000
const CONNECTOR_SYNC_HEARTBEAT_MS = 60_000

export type ConnectorSyncTrigger = 'scheduled' | 'manual' | 'login'

export async function listConnectors(deps: Deps, userId: string): Promise<ConnectorSummary[]> {
  return Promise.all(
    (await deps.connectorsRepo.list(userId)).map(async (record) =>
      toConnectorSummary(
        deps,
        record,
        FILM_CONNECTORS.has(record.kind) ? await deps.importItemsRepo.count({ connectorId: record.id }) : null,
      ),
    ),
  )
}

export async function saveDoubanConnector(
  deps: Deps,
  userId: string,
  input: DoubanConnectorInput,
): Promise<ConnectorSummary> {
  const profileId = normalizeDoubanProfileId(input.profileId)
  const current = await deps.connectorsRepo.findByKind(userId, 'douban')
  const record = await deps.connectorsRepo.save(userId, 'douban', {
    externalAccountId: profileId,
    displayName: profileId,
    avatarUrl: null,
    settings: {
      ...current?.settings,
      requestPolicy: input.requestPolicy ?? (current ? (connectorPolicy(current) ?? 'save') : 'save'),
    },
    credentialsEncrypted: null,
    status: 'connected',
    enabled: input.enabled,
  })
  return toConnectorSummary(deps, record)
}

export async function updateConnector(
  deps: Deps,
  userId: string,
  id: string,
  input: { enabled?: boolean; requestPolicy?: ImportPolicy },
): Promise<ConnectorSummary | null> {
  const current = await deps.connectorsRepo.get(userId, id)
  if (!current) return null
  if (input.requestPolicy && !FILM_CONNECTORS.has(current.kind)) throw new ConnectorPolicyUnsupportedError()
  const record = await deps.connectorsRepo.updateState(
    userId,
    id,
    {
      enabled: input.enabled,
      ...(input.requestPolicy ? { settings: { ...current.settings, requestPolicy: input.requestPolicy } } : {}),
    },
    current.updatedAt,
  )
  if (!record && (await deps.connectorsRepo.get(userId, id))) throw new StaleWriteError()
  return record ? toConnectorSummary(deps, record) : null
}

export async function deleteConnector(deps: Deps, userId: string, id: string) {
  const current = await deps.connectorsRepo.get(userId, id)
  if (!current) return false
  const deleted = await deps.connectorsRepo.delete(userId, id, current.updatedAt)
  if (!deleted && (await deps.connectorsRepo.get(userId, id))) throw new StaleWriteError()
  return deleted
}

export async function syncConnector(
  deps: Deps,
  env: Env,
  userId: string,
  id: string,
  trigger: ConnectorSyncTrigger = 'scheduled',
): Promise<ConnectorSyncResult> {
  const connector = await deps.connectorsRepo.get(userId, id)
  if (!connector) throw new Error('Connector was not found.')
  try {
    const result =
      connector.kind === 'douban'
        ? await syncDoubanConnector(deps, env, connector)
        : connector.kind === 'trakt'
          ? await syncTraktConnector(deps, env, connector, connectorPolicy(connector) ?? 'save')
          : await syncMusicPlaylists(deps, env, connector, trigger !== 'scheduled')
    await deps.connectorsRepo.markSynced(connector.id, result, null)
    return result
  } catch (error) {
    if (await noteMetadataBusy(deps, error, Date.now())) throw error
    const providerMessage = error instanceof Error ? error.message : 'Connector sync failed.'
    await deps.connectorsRepo.markSynced(
      connector.id,
      null,
      error instanceof MusicProfileGoneError ? MUSIC_PROFILE_GONE : 'Connector synchronization failed.',
    )
    // Credentials that no longer open are as good as a lost sign-in: the member signs in again. Only
    // Trakt signs in; Douban and music services read a public profile.
    if (
      connector.kind === 'trakt' &&
      (error instanceof ConnectorCredentialsUnreadableError || /expired|session|login/i.test(providerMessage))
    ) {
      await deps.connectorsRepo.updateState(userId, connector.id, { status: 'reauth_required' })
    }
    throw new ConnectorSyncQueueError()
  }
}

export interface ConnectorSyncMessage {
  type: 'connector_sync'
  userId: string
  connectorId: string
  jobId: string
  traceparent?: string
  tracestate?: string
}

export async function enqueueConnectorSync(
  deps: Deps,
  userId: string,
  connectorId: string,
  idempotencyKey: string,
): Promise<ConnectorSyncJobSummary> {
  const connector = await deps.connectorsRepo.get(userId, connectorId)
  if (!connector) throw new ConnectorNotFoundError()
  const requestHash = await hashSecret(JSON.stringify({ connectorId }))
  const existing = await deps.connectorSyncJobsRepo.findByIdempotency(userId, idempotencyKey)
  if (existing) {
    if (existing.requestHash !== requestHash) throw new ConnectorSyncIdempotencyConflictError()
    await republishQueuedConnectorSync(deps, existing)
    return toConnectorSyncJobSummary(existing)
  }
  const createdAt = new Date().toISOString()
  const job: ConnectorSyncJobRecord = {
    id: crypto.randomUUID(),
    userId,
    connectorId,
    idempotencyKey,
    requestHash,
    status: 'queued',
    result: null,
    error: null,
    leaseOwner: null,
    leaseExpiresAt: null,
    createdAt,
    startedAt: null,
    completedAt: null,
  }
  if (!(await deps.connectorSyncJobsRepo.create(job))) {
    const raced = await deps.connectorSyncJobsRepo.findByIdempotency(userId, idempotencyKey)
    if (!raced || raced.requestHash !== requestHash) throw new ConnectorSyncIdempotencyConflictError()
    await republishQueuedConnectorSync(deps, raced)
    return toConnectorSyncJobSummary(raced)
  }
  try {
    await deps.connectorSyncQueue.enqueue({ userId, connectorId, jobId: job.id })
  } catch {
    throw new ConnectorSyncQueueError()
  }
  return toConnectorSyncJobSummary(job)
}

export async function recoverQueuedConnectorSyncJobs(deps: Deps, limit = 100): Promise<number> {
  const jobs = await deps.connectorSyncJobsRepo.listQueued(limit)
  await Promise.all(jobs.map((job) => republishQueuedConnectorSync(deps, job)))
  return jobs.length
}

async function republishQueuedConnectorSync(deps: Deps, job: ConnectorSyncJobRecord): Promise<void> {
  if (job.status !== 'queued') return
  try {
    await deps.connectorSyncQueue.enqueue({ userId: job.userId, connectorId: job.connectorId, jobId: job.id })
  } catch {
    throw new ConnectorSyncQueueError()
  }
}

export async function getConnectorSyncJob(
  deps: Deps,
  userId: string,
  id: string,
): Promise<ConnectorSyncJobSummary | null> {
  const job = await deps.connectorSyncJobsRepo.get(userId, id)
  return job ? toConnectorSyncJobSummary(job) : null
}

export async function processConnectorSyncJob(
  deps: Deps,
  env: Env,
  message: ConnectorSyncMessage,
): Promise<number | null> {
  const job = await deps.connectorSyncJobsRepo.get(message.userId, message.jobId)
  if (!job || job.connectorId !== message.connectorId) return null
  if (job.status === 'completed' || job.status === 'failed') return null
  const claimedAt = new Date()
  const leaseOwner = crypto.randomUUID()
  const leaseExpiresAt = new Date(claimedAt.getTime() + CONNECTOR_SYNC_LEASE_MS).toISOString()
  if (!(await deps.connectorSyncJobsRepo.claim(message.jobId, leaseOwner, claimedAt.toISOString(), leaseExpiresAt))) {
    const persisted = await deps.connectorSyncJobsRepo.get(message.userId, message.jobId)
    return persisted?.status === 'completed' || persisted?.status === 'failed' ? null : 60
  }
  const stopHeartbeat = startConnectorSyncLeaseHeartbeat(deps, message.jobId, leaseOwner)
  try {
    const result = await syncConnector(deps, env, message.userId, message.connectorId, 'manual').then(
      async (result) => {
        await stopHeartbeat()
        return result
      },
      async (error: unknown) => {
        try {
          await stopHeartbeat()
        } catch (heartbeatError) {
          if (!(error instanceof MetadataBusyError)) throw heartbeatError
        }
        throw error
      },
    )
    return (await deps.connectorSyncJobsRepo.complete(message.jobId, leaseOwner, result, new Date().toISOString()))
      ? null
      : 60
  } catch (error) {
    if (error instanceof MetadataBusyError) {
      await deps.connectorSyncJobsRepo.requeue(message.jobId, leaseOwner)
      throw error
    }
    console.warn(
      JSON.stringify({
        event: 'connector.sync.failed',
        jobId: message.jobId,
        connectorId: message.connectorId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    return (await deps.connectorSyncJobsRepo.fail(
      message.jobId,
      leaseOwner,
      'Connector synchronization failed.',
      new Date().toISOString(),
    ))
      ? null
      : 60
  }
}

function startConnectorSyncLeaseHeartbeat(deps: Deps, jobId: string, leaseOwner: string): () => Promise<void> {
  let inFlight = Promise.resolve()
  let renewalError: Error | null = null
  const timer = setInterval(() => {
    inFlight = inFlight.then(async () => {
      const now = new Date()
      const renewed = await deps.connectorSyncJobsRepo.renew(
        jobId,
        leaseOwner,
        now.toISOString(),
        new Date(now.getTime() + CONNECTOR_SYNC_LEASE_MS).toISOString(),
      )
      if (!renewed) renewalError = new Error('Connector sync lease was lost.')
    })
  }, CONNECTOR_SYNC_HEARTBEAT_MS)
  return async () => {
    clearInterval(timer)
    await inFlight
    if (renewalError) throw renewalError
  }
}

export async function syncEnabledConnectors(deps: Deps, env: Env): Promise<void> {
  const connectors = await deps.connectorsRepo.listEnabled()
  for (const connector of connectors) {
    try {
      await syncConnector(deps, env, connector.userId, connector.id, 'scheduled')
    } catch (error) {
      if (error instanceof MetadataBusyError) throw error
      console.error(
        JSON.stringify({
          event: 'connector.sync.failed',
          connectorId: connector.id,
          kind: connector.kind,
          message: error instanceof Error ? error.message : 'Connector sync failed.',
        }),
      )
    }
  }
}

export function listConnectorPlaylists(
  deps: Deps,
  userId: string,
  connectorId: string,
): Promise<MusicCollectionSummary[]> {
  return deps.musicCollectionsRepo.listForConnector(userId, connectorId)
}

export async function saveConnectorPlaylistSelection(
  deps: Deps,
  userId: string,
  connectorId: string,
  selectedPlaylistIds: string[],
): Promise<{ selectedPlaylistIds: string[]; syncJob: ConnectorSyncJobSummary }> {
  const laneKey = `playlist-selection:${userId}:${connectorId}`
  const owner = crypto.randomUUID()
  const now = new Date()
  const lease = await deps.dispatchLanesRepo.acquire(
    laneKey,
    owner,
    now.toISOString(),
    new Date(now.getTime() + 60_000).toISOString(),
  )
  if (!lease.acquired) throw new ResourceConflictError('The playlist selection is already being updated.')
  try {
    return await replaceConnectorPlaylistSelection(deps, userId, connectorId, selectedPlaylistIds)
  } finally {
    const releasedAt = new Date().toISOString()
    await deps.dispatchLanesRepo.release(laneKey, owner, releasedAt, releasedAt)
  }
}

async function replaceConnectorPlaylistSelection(
  deps: Deps,
  userId: string,
  connectorId: string,
  selectedPlaylistIds: string[],
) {
  const connector = await deps.connectorsRepo.get(userId, connectorId)
  if (!connector || FILM_CONNECTORS.has(connector.kind) || !deps.musicPlatforms.has(connector.kind)) {
    throw new ResourceNotFoundError('Music connector was not found.')
  }
  const collections = await deps.musicCollectionsRepo.listForConnector(userId, connectorId)
  const knownIds = new Set(collections.map((item) => item.id))
  if (selectedPlaylistIds.some((id) => !knownIds.has(id)))
    throw new ResourceNotFoundError('Connector playlist was not found.')

  const uniqueIds = [...new Set(selectedPlaylistIds)].sort()
  const selectionIds = JSON.stringify(uniqueIds)
  let revision = connector.settings.playlistSelectionRevision
  if (!revision || connector.settings.playlistSelectionIds !== selectionIds) {
    revision = crypto.randomUUID()
    const updated = await deps.connectorsRepo.updateState(
      userId,
      connectorId,
      { settings: { ...connector.settings, playlistSelectionRevision: revision, playlistSelectionIds: selectionIds } },
      connector.updatedAt,
    )
    if (!updated) throw new ResourceConflictError('The connector changed while its playlist selection was being saved.')
  }
  await deps.musicCollectionsRepo.setLibrarySelections(userId, connectorId, uniqueIds, new Date().toISOString())
  const syncJob = await enqueueConnectorSync(deps, userId, connectorId, `playlist-selection:${revision}`)
  return { selectedPlaylistIds: uniqueIds, syncJob }
}

export async function getConnectorPlaylistSelection(deps: Deps, userId: string, connectorId: string) {
  const connector = await deps.connectorsRepo.get(userId, connectorId)
  if (!connector || FILM_CONNECTORS.has(connector.kind) || !deps.musicPlatforms.has(connector.kind))
    throw new ResourceNotFoundError('Music connector was not found.')
  const items = await deps.musicCollectionsRepo.listForConnector(userId, connectorId)
  return {
    selectedPlaylistIds: items
      .filter((item) => item.libraryAddedAt !== null)
      .map((item) => item.id)
      .sort(),
  }
}

function toConnectorSyncJobSummary(job: ConnectorSyncJobRecord): ConnectorSyncJobSummary {
  return {
    id: job.id,
    connectorId: job.connectorId,
    status: job.status,
    result: job.result,
    error: job.error,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
  }
}

export class ConnectorNotFoundError extends Error {}
/** Only film connectors (Douban, Trakt) take a request policy. */
export class ConnectorPolicyUnsupportedError extends Error {}
export class ConnectorSyncIdempotencyConflictError extends Error {}
export class ConnectorSyncQueueError extends Error {}
/** The music profile a member linked no longer exists on its service. */
class MusicProfileGoneError extends Error {}
const MUSIC_PROFILE_GONE = 'This profile no longer exists. Link your profile again.'

async function syncDoubanConnector(deps: Deps, env: Env, connector: ConnectorRecord): Promise<LibraryImportSyncResult> {
  const tmdb = await resolveSourceTarget(deps, 'tmdb')
  const entries = await deps.libraryImporters.douban.fetchEntries(connector.externalAccountId)
  return importLibraryEntries(deps, env, connector, entries, tmdb)
}

async function syncMusicPlaylists(
  deps: Deps,
  env: Env,
  connector: ConnectorRecord,
  forceRefresh: boolean,
): Promise<MusicPlaylistSyncResult> {
  const platform = getMusicPlatform(deps, connector.kind)
  const session = await openPublicMusicSession(deps, env, platform)
  const profile = await session.findProfile(connector.externalAccountId)
  if (!profile.some((item) => item.externalAccountId === connector.externalAccountId)) {
    throw new MusicProfileGoneError()
  }
  const remotePlaylists = await session.listPlaylists(connector.externalAccountId)
  const existing = await deps.musicCollectionsRepo.listForConnector(connector.userId, connector.id)
  const selectedCollections: Array<{ id: string; externalId: string; tracks: ImportedMusicTrack[] }> = []
  for (const playlist of remotePlaylists) {
    const current = existing.find((item) => item.externalId === playlist.externalId)
    const collection = await deps.musicCollectionsRepo.upsert(connector.userId, {
      connectorId: connector.id,
      kind: 'playlist',
      provider: connector.kind,
      externalId: playlist.externalId,
      title: playlist.title,
      description: playlist.description,
      coverUrl: playlist.coverUrl,
      ownerName: playlist.ownerName,
      trackCount: playlist.trackCount,
      libraryAddedAt: current?.libraryAddedAt ?? null,
      remoteUpdatedAt: playlist.remoteUpdatedAt,
      lastSyncedAt: current?.lastSyncedAt ?? null,
    })
    if (!collection.libraryAddedAt) continue
    selectedCollections.push({ id: collection.id, externalId: playlist.externalId, tracks: [] })
  }

  for (const collection of selectedCollections) {
    collection.tracks = await session.listTracks(collection.externalId)
  }
  const hydratedTracks = await hydrateReleaseMetadata(
    deps,
    platform,
    session,
    selectedCollections.flatMap((collection) => collection.tracks),
    forceRefresh,
  )
  let trackOffset = 0
  for (const collection of selectedCollections) {
    const playlistTracks = hydratedTracks.slice(trackOffset, trackOffset + collection.tracks.length)
    trackOffset += collection.tracks.length
    await deps.musicCollectionsRepo.replaceTracks(collection.id, playlistTracks)
    await deps.musicCollectionsRepo.updateSnapshot(connector.userId, collection.id, {
      trackCount: playlistTracks.length,
      lastSyncedAt: new Date().toISOString(),
    })
  }
  await deps.musicCollectionsRepo.deleteMissingConnectorCollections(
    connector.id,
    remotePlaylists.map((item) => item.externalId),
  )
  // Whether each song can be fetched is checked with the music source of the service, once for every member.
  await refreshMusicSourceAvailability(deps, env, platform.id)
  for (const collection of selectedCollections) {
    await evaluateMusicCollectionSubscription(deps, connector.userId, collection.id)
  }
  return {
    capability: 'music.playlists.read',
    playlists: remotePlaylists.length,
    selectedPlaylists: selectedCollections.length,
    tracks: hydratedTracks.length,
  }
}

async function hydrateReleaseMetadata(
  deps: Deps,
  platform: MusicPlatform,
  session: MusicPlatformSession,
  tracks: ImportedMusicTrack[],
  force: boolean,
): Promise<ImportedMusicTrack[]> {
  const releaseIds = [...new Set(tracks.flatMap((track) => (track.release ? [track.release.externalId] : [])))]
  if (releaseIds.length === 0) return tracks
  const staleBefore = force
    ? new Date().toISOString()
    : new Date(Date.now() - MUSIC_RELEASE_METADATA_TTL_MS).toISOString()
  const cached = await deps.musicCollectionsRepo.listReleaseMetadata(platform.id, releaseIds, staleBefore)
  const metadata = new Map(cached.map((release) => [release.externalId, release]))
  const missingIds = releaseIds.filter((id) => !metadata.has(id))
  const updatedAt = new Date().toISOString()
  const imported = await session.getReleases(missingIds)
  for (const release of imported) {
    metadata.set(release.externalId, { provider: platform.id, ...release, updatedAt })
  }

  const unresolvedIds = missingIds.filter((id) => !metadata.has(id))
  if (unresolvedIds.length > 0) {
    throw new Error(`${platform.id} did not return release metadata for ${unresolvedIds.join(', ')}.`)
  }
  return tracks.map((track) => applyReleaseMetadata(track, metadata))
}

function applyReleaseMetadata(
  track: ImportedMusicTrack,
  metadata: Map<string, MusicReleaseMetadata>,
): ImportedMusicTrack {
  if (!track.release) return track
  const release = metadata.get(track.release.externalId)
  if (!release) return track
  return {
    ...track,
    release: {
      ...track.release,
      title: release.title,
      artists: release.artists,
      releaseDate: release.releaseDate,
      releaseType: release.releaseType,
      providerReleaseType: release.providerReleaseType,
      coverUrl: release.coverUrl,
      metadataUpdatedAt: release.updatedAt,
    },
    coverUrl: release.coverUrl ?? track.coverUrl,
  }
}

async function importLibraryEntries(
  deps: Deps,
  env: Env,
  connector: ConnectorRecord,
  entries: ImportedLibraryEntry[],
  tmdb: SourceTarget,
): Promise<LibraryImportSyncResult> {
  const refOf = (entry: ImportedLibraryEntry) => `douban:${entry.sourceId}`
  const refs = [...new Set(entries.map(refOf))]
  const resolutions = await deps.importRefCache.get(refs)
  const retryBefore = new Date(Date.now() - DOUBAN_MISS_TTL_MS).toISOString()
  const titles: ImportedTitle[] = []
  let budget = DOUBAN_MATCH_BUDGET
  let unseen = refs.filter((ref) => !resolutions.has(ref)).length
  let pending = false
  let unmatched = 0
  for (const entry of entries) {
    const ref = refOf(entry)
    let resolution = resolutions.get(ref)
    if (!resolution || (resolution.mediaKey === null && resolution.resolvedAt <= retryBefore)) {
      // An old miss can wait until the new subjects have had a turn.
      if (budget === 0 || (resolution && budget <= unseen)) {
        pending = true
        continue
      }
      budget -= 1
      if (!resolution) unseen -= 1
      const release = await claimMetadataRead(deps.dispatchLanesRepo, `import-match:${ref}`)
      if (!release) {
        pending = true
        continue
      }
      try {
        resolution = (await deps.importRefCache.get([ref])).get(ref)
        if (!resolution || (resolution.mediaKey === null && resolution.resolvedAt <= retryBefore)) {
          const match = await matchImportedEntry(deps, entry, tmdb)
          const mediaKey = match ? buildTmdbMediaKey(match.kind, match.id) : null
          resolution = (await deps.importRefCache.put([{ ref, mediaKey }], new Date().toISOString())).get(ref)
        }
      } finally {
        await release()
      }
      if (!resolution) throw new Error(`Import resolution for ${ref} was not saved.`)
      resolutions.set(ref, resolution)
    }
    const title = resolution.mediaKey && parseTmdbMediaKey(resolution.mediaKey)
    if (!title) {
      unmatched += 1
      continue
    }
    titles.push({
      ...title,
      status: entry.status === 'collect' ? 'watched' : 'saved',
      at: entry.markedAt,
    })
  }
  const outcome = await applyImport(
    deps,
    env,
    connector.userId,
    { connectorId: connector.id },
    titles,
    connectorPolicy(connector) ?? 'save',
    { prune: !pending },
  )
  return {
    capability: 'library.import',
    scanned: entries.length,
    imported: outcome.added,
    saved: outcome.saved,
    watched: outcome.watched,
    unmatched,
    requested: outcome.requested,
    excluded: outcome.excluded,
  }
}

async function matchImportedEntry(
  deps: Deps,
  entry: ImportedLibraryEntry,
  tmdb: SourceTarget,
): Promise<MediaSearchItem | null> {
  for (const query of [entry.title, ...entry.aliases].filter(Boolean)) {
    const now = Date.now()
    const until = await metadataCooldownUntil(deps, now)
    if (until !== null) throw new MetadataBusyError(Math.ceil((until - now) / 1000))
    const match = chooseBestMatch(entry, query, await deps.mediaProvider.search(tmdb, query))
    if (match) return match
  }
  return null
}

export function toConnectorSummary(
  deps: Deps,
  record: ConnectorRecord,
  imported: ConnectorSummary['imported'] = null,
): ConnectorSummary {
  const definition =
    record.kind === 'douban' || record.kind === 'trakt'
      ? CONNECTOR_DEFINITIONS[record.kind]
      : musicPlatformConnectorDefinition(getMusicPlatform(deps, record.kind))
  return {
    id: record.id,
    kind: record.kind,
    displayName: record.displayName,
    avatarUrl: record.avatarUrl,
    externalAccountId: record.externalAccountId,
    authModes: [...definition.authModes],
    capabilities: [...definition.capabilities],
    status: record.status,
    enabled: record.enabled,
    lastSyncedAt: record.lastSyncedAt,
    lastError: record.lastError,
    lastResult: record.lastResult,
    requestPolicy: connectorPolicy(record),
    imported,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function normalizeDoubanProfileId(value: string): string {
  const trimmed = value.trim()
  const match = trimmed.match(/douban\.com\/people\/([^/?#]+)/)
  return decodeURIComponent(match?.[1] ?? trimmed)
}
