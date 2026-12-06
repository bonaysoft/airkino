import { ConnectorCredentialsUnreadableError } from '@server/domain/connector-credentials'
import { chooseBestMatch } from '@server/domain/douban-match'
import type { Env } from '@server/env'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError, StaleWriteError } from '@server/kernel/errors'
import { hashSecret } from '@server/modules/identity'
import {
  metadataCooldownUntil,
  noteMetadataBusy,
  resolveSourceTarget,
  type SourceTarget,
} from '@server/modules/metadata'
import { dispatchJob, enqueueJob, type Job, type JobOutcome, latestJob } from '@server/modules/platform'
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
import { applyImport, type ImportedTitle } from './imports'
import { claimMetadataRead } from './metadata-read-lease'
import { getMusicPlatform, musicPlatformConnectorDefinition } from './music-platforms'
import { openPublicMusicSession, refreshMusicSourceAvailability } from './music-sources'
import { checkPlaylistRequests } from './playlist-requests'
import type {
  ConnectorRecord,
  ImportedLibraryEntry,
  ImportedMusicTrack,
  MusicPlatform,
  MusicPlatformSession,
  MusicReleaseMetadata,
} from './ports'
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

/** What a connector sync job is told: whose connector, and the request it was made from. */
interface ConnectorSyncPayload {
  userId: string
  connectorId: string
  requestHash: string
}
type ConnectorSyncJob = Job<ConnectorSyncPayload, never, ConnectorSyncResult>

/**
 * Queues a sync of the connector. The same idempotency key for the same connector returns the
 * job it made the first time, finished or not, and wakes it again while it is still queued.
 */
export async function enqueueConnectorSync(
  deps: Deps,
  userId: string,
  connectorId: string,
  idempotencyKey: string,
): Promise<ConnectorSyncJobSummary> {
  const connector = await deps.connectorsRepo.get(userId, connectorId)
  if (!connector) throw new ConnectorNotFoundError()
  const requestHash = await hashSecret(JSON.stringify({ connectorId }))
  const dedupeKey = `${userId}:${idempotencyKey}`
  const job =
    ((await latestJob(deps, 'connector_sync', dedupeKey)) as ConnectorSyncJob | null) ??
    (
      await enqueueJob<ConnectorSyncPayload>(deps, {
        kind: 'connector_sync',
        dedupeKey,
        payload: { userId, connectorId, requestHash },
        requestedByUserId: userId,
      })
    ).job
  if (job.payload.requestHash !== requestHash) throw new ConnectorSyncIdempotencyConflictError()
  if (job.status === 'queued') {
    try {
      await dispatchJob(deps, job)
    } catch {
      throw new ConnectorSyncQueueError()
    }
  }
  return toConnectorSyncJobSummary(job as ConnectorSyncJob)
}

export async function getConnectorSyncJob(
  deps: Deps,
  userId: string,
  id: string,
): Promise<ConnectorSyncJobSummary | null> {
  const job = await deps.jobsRepo.get(id)
  if (job?.kind !== 'connector_sync') return null
  const sync = job as ConnectorSyncJob
  return sync.payload.userId === userId ? toConnectorSyncJobSummary(sync) : null
}

/** Runs a connector sync job. AirMeta saying it is busy is thrown, for the caller to wait it out. */
export async function runConnectorSyncJob(deps: Deps, env: Env, job: Job): Promise<JobOutcome> {
  const { userId, connectorId } = (job as ConnectorSyncJob).payload
  try {
    return { status: 'succeeded', result: await syncConnector(deps, env, userId, connectorId, 'manual') }
  } catch (error) {
    if (error instanceof MetadataBusyError) throw error
    console.warn(
      JSON.stringify({
        event: 'connector.sync.failed',
        jobId: job.id,
        connectorId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    return { status: 'failed', error: 'Connector synchronization failed.' }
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
  const now = Date.now()
  if (!(await deps.leases.acquire(laneKey, owner, now, now + 60_000))) {
    throw new ResourceConflictError('The playlist selection is already being updated.')
  }
  try {
    return await replaceConnectorPlaylistSelection(deps, userId, connectorId, selectedPlaylistIds)
  } finally {
    await deps.leases.release(laneKey, owner, Date.now())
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

function toConnectorSyncJobSummary(job: ConnectorSyncJob): ConnectorSyncJobSummary {
  const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString())
  return {
    id: job.id,
    connectorId: job.payload.connectorId,
    status: job.status === 'succeeded' ? 'completed' : job.status,
    result: job.result,
    error: job.error,
    createdAt: new Date(job.createdAt).toISOString(),
    startedAt: iso(job.startedAt),
    completedAt: iso(job.finishedAt),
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
    await checkPlaylistRequests(deps, connector.userId, collection.id)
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
      const release = await claimMetadataRead(deps.leases, `import-match:${ref}`)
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
