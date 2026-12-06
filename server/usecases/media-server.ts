import { ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { resolveSourceTarget } from '@server/modules/metadata'
import type { Deps } from './deps'
import type { MediaFileRecord, MediaServerTitle } from './ports'
import { resolveStorageConfig } from './storages'
import { openStoredFile, requireStorageGateway, type StoredFileAccess } from './stored-files'

/** How many uncatalogued archived files one scheduled run adds to the Jellyfin libraries. */
const CATALOG_BACKFILL_LIMIT = 25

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
  await deps.mediaServerCatalog.addKnownFile(await resolveSourceTarget(deps, 'tmdb'), title, {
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

/** How a Jellyfin client plays a stored file: a redirect to a storage link, or through the Worker. */
export async function storedFilePlayback(
  deps: Deps,
  credentialsSecret: string,
  storageId: string,
  key: string,
): Promise<StoredFileAccess> {
  const opened = await openStoredFile(deps, credentialsSecret, { storageId, objectKey: key, located: true })
  if (opened.kind === 'unsupported')
    throw new ResourceConflictError(`A ${opened.storage} storage cannot be played from.`)
  // A located key is never asked about, so it is never missing here.
  if (opened.kind === 'missing') throw new ResourceNotFoundError('The stored file is missing.')
  return opened
}
