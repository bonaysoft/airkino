// Files into the library (ADR 0024): every stored object, whether a download archived it or a
// storage scan found it, is placed by its media kind and filed in the one catalog that the web
// app's libraries and Jellyfin clients both read.

import type { ArchivedFile } from '@server/domain/media-file'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import type { LibraryFileRecord, StoredObject } from '@server/modules/library'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import type { Deps } from './deps'
import { type FileSource, kindOfDownload, type MediaKind } from './media-kinds'
import { claimMetadataRead } from './metadata-read-lease'
import { resolveStorageConfig } from './storages'
import { openStoredFile, requireStorageGateway, type StoredFileAccess } from './stored-files'

/** How many unfiled uploads one backfill run tries. */
const BACKFILL_LIMIT = 30
/** An upload that failed to file is tried again after an hour; one that files nothing after a day. */
const FAILED_RETRY_MS = 3_600_000
const UNFILED_RETRY_MS = 24 * FAILED_RETRY_MS

/** Files a stored object where its kind places it; null when the kind files nothing for it. */
export async function fileStoredObject(
  deps: Deps,
  kind: MediaKind,
  source: FileSource,
  object: StoredObject,
): Promise<LibraryFileRecord | null> {
  const placement = await kind.locate(deps, source)
  return placement ? deps.libraryCatalog.file(placement, object) : null
}

/**
 * Files an archived file of a download. Returns null for a file the library does not hold (no
 * kind places it), or one no longer in its storage.
 */
export async function fileArchivedFile(
  deps: Deps,
  credentialsSecret: string,
  file: ArchivedFile,
): Promise<LibraryFileRecord | null> {
  const kind = kindOfDownload(file)
  if (!kind) return null
  const { config } = await resolveStorageConfig(deps, credentialsSecret, file.storageId)
  const key = await requireStorageGateway(deps, config.kind).locateUpload(config, file.objectKey)
  if (!key) return null
  return fileStoredObject(
    deps,
    kind,
    { from: 'download', file },
    { storageId: file.storageId, key, path: file.objectKey, name: file.fileName, sizeBytes: file.sizeBytes },
  )
}

/**
 * Files a download's file as its upload completes. A failure (such as TMDB being unreachable)
 * does not fail the upload: the scheduled backfill files it later.
 */
export async function fileCompletedUpload(deps: Deps, credentialsSecret: string, file: ArchivedFile): Promise<void> {
  try {
    await fileArchivedFile(deps, credentialsSecret, file)
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'library_file.deferred',
        downloadId: file.downloadId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
  }
}

/**
 * Files completed uploads the library holds no file for: downloads archived before the library
 * held their kind, and files whose filing failed as their upload completed. An upload that files
 * nothing, or fails, waits before it is tried again; a removed file is never filed again.
 */
export async function backfillLibraryFiles(
  deps: Deps,
  credentialsSecret: string,
  now = Date.now(),
): Promise<{ filed: number; failed: number }> {
  const counts = { filed: 0, failed: 0 }
  const uploads = deps.downloadUploadsRepo
  if (!uploads || (await metadataCooldownUntil(deps, now))) return counts
  const release = await claimMetadataRead(deps.leases, 'backfill-library-files')
  if (!release) return counts
  try {
    for (const file of await uploads.listUnfiled(now, BACKFILL_LIMIT)) {
      try {
        if (await fileArchivedFile(deps, credentialsSecret, file)) counts.filed += 1
        else await uploads.deferFiling(file.uploadId, now + UNFILED_RETRY_MS)
      } catch (error) {
        if (error instanceof MetadataBusyError) {
          await noteMetadataBusy(deps, error, now)
          await uploads.deferFiling(file.uploadId, now + error.retryAfterSeconds * 1000)
          break
        }
        counts.failed += 1
        await uploads.deferFiling(file.uploadId, now + FAILED_RETRY_MS)
        console.warn(
          JSON.stringify({
            event: 'library_file.backfill.failed',
            downloadId: file.downloadId,
            errorClass: error instanceof Error ? error.name : 'UnknownError',
          }),
        )
      }
    }
  } finally {
    await release()
  }
  if (counts.filed + counts.failed > 0)
    console.info(JSON.stringify({ event: 'library_file.backfill.completed', ...counts }))
  return counts
}

/**
 * Takes a file out of the library: the stored object stays, and the works above it leave the
 * libraries once nothing under them is held. A removed file is not filed again by the backfill.
 */
export async function removeLibraryFile(deps: Deps, fileId: string): Promise<void> {
  if (!(await deps.libraryCatalog.removeFile(fileId))) throw new ResourceNotFoundError('Media file not found.')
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
