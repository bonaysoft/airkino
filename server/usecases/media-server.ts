import type { Deps } from './deps'
import { getActiveTmdbSource } from './media-sources'
import type { MediaFileRecord, MediaServerTitle, StorageGateway } from './ports'
import { ResourceConflictError, ResourceUnavailableError } from './resource-errors'
import { resolveStorageConfig } from './storages'

/** How many uncatalogued archived files one scheduled run adds to the Jellyfin libraries. */
const CATALOG_BACKFILL_LIMIT = 25
/** How long a playback link lasts; players request a new one through Jellyfin each time they open a file. */
const PLAYBACK_LINK_TTL_SECONDS = 3600

/** The Jellyfin title an indexed file plays as, or null for a series file whose episode is unknown. */
export function mediaServerTitle(record: MediaFileRecord): MediaServerTitle | null {
  if (record.mediaType === 'movie') return { kind: 'movie', tmdbId: record.tmdbId }
  if (record.seasonNumber === null || record.episodeNumber === null) return null
  return {
    kind: 'episode',
    tmdbId: record.tmdbId,
    seasonNumber: record.seasonNumber,
    episodeNumber: record.episodeNumber,
  }
}

/**
 * Adds an indexed archived file to the Jellyfin libraries under its known TMDB id, so it can
 * be played without a library scan. Returns false when the file cannot be added: a series file
 * whose episode is unknown, or a file that is no longer in its storage.
 */
export async function catalogArchivedFile(
  deps: Deps,
  credentialsSecret: string,
  record: MediaFileRecord,
): Promise<boolean> {
  const title = mediaServerTitle(record)
  if (!title) return false
  const { config } = await resolveStorageConfig(deps, credentialsSecret, record.storageId)
  const key = await requireStorageGateway(deps, config.kind).locateUpload(config, record.objectKey)
  if (!key) return false
  await deps.mediaServerCatalog.addKnownFile(await getActiveTmdbSource(deps), title, {
    storageId: record.storageId,
    key,
    path: record.objectKey,
    name: record.fileName,
    sizeBytes: record.sizeBytes,
  })
  return true
}

/**
 * Adds a file to the Jellyfin libraries as its index entry is written. A failure does not fail
 * the upload: the scheduled backfill adds the file later.
 */
export async function catalogIndexedFile(deps: Deps, credentialsSecret: string, record: MediaFileRecord) {
  try {
    await catalogArchivedFile(deps, credentialsSecret, record)
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'media_server.catalog.deferred',
        mediaFileId: record.id,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
  }
}

/** Adds indexed archived files the Jellyfin libraries do not hold yet. */
export async function backfillMediaServerCatalog(
  deps: Deps,
  credentialsSecret: string,
): Promise<{ added: number; failed: number }> {
  const records = await deps.mediaServerCatalog.listUncataloguedFiles(CATALOG_BACKFILL_LIMIT)
  let added = 0
  let failed = 0
  for (const record of records) {
    try {
      if (await catalogArchivedFile(deps, credentialsSecret, record)) added += 1
      else failed += 1
    } catch (error) {
      failed += 1
      console.warn(
        JSON.stringify({
          event: 'media_server.catalog.backfill.failed',
          mediaFileId: record.id,
          errorClass: error instanceof Error ? error.name : 'UnknownError',
        }),
      )
    }
  }
  if (records.length > 0)
    console.info(JSON.stringify({ event: 'media_server.catalog.backfill.completed', added, failed }))
  return { added, failed }
}

/** A short-lived link a Jellyfin client is redirected to, to play a stored file. */
export async function storedFileDownloadLink(
  deps: Deps,
  credentialsSecret: string,
  storageId: string,
  key: string,
): Promise<string> {
  const { config } = await resolveStorageConfig(deps, credentialsSecret, storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  if (!gateway.createDownloadLink) {
    throw new ResourceConflictError(`A ${config.kind} storage cannot hand out playback links.`)
  }
  return gateway.createDownloadLink(config, { objectKey: key, expiresInSeconds: PLAYBACK_LINK_TTL_SECONDS })
}

export function requireStorageGateway(deps: Deps, kind: keyof NonNullable<Deps['storageGateways']>): StorageGateway {
  const gateway = deps.storageGateways?.[kind]
  if (!gateway) throw new ResourceUnavailableError('Storage gateway is not configured.')
  return gateway
}
