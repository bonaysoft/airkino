// Files into the library (ADR 0024): every stored object, whether a download archived it or a
// storage scan found it, is placed by its media kind and filed in the one catalog that the web
// app's libraries and Jellyfin clients both read.

import type { ArchivedFile } from '@server/kernel/domain/media-file'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { metadataCooldownUntil, noteMetadataBusy } from '@server/modules/metadata'
import {
  type ArchivedFileStream,
  openArchivedFile,
  openStoredFile,
  requireStorageGateway,
  resolveStorageConfig,
  type StoredFileAccess,
} from '@server/modules/storage'
import type { LibraryFileRecord } from '../ports'
import type { LibraryDeps } from './deps'
import { fileStoredObject } from './files'
import { kindOfDownload } from './kinds'
import { claimMetadataRead } from './metadata-read-lease'

/** How many unfiled uploads one backfill run tries. */
const BACKFILL_LIMIT = 30
/** An upload that failed to file is tried again after an hour; one that files nothing after a day. */
const FAILED_RETRY_MS = 3_600_000
const UNFILED_RETRY_MS = 24 * FAILED_RETRY_MS

/**
 * Files an archived file of a download. Returns null for a file the library does not hold (no
 * kind places it), or one no longer in its storage.
 */
export async function fileArchivedFile(
  deps: LibraryDeps,
  credentialsSecret: string,
  file: ArchivedFile,
): Promise<LibraryFileRecord | null> {
  if (!kindOfDownload(deps.mediaKinds.library, file)) return null
  const { config } = await resolveStorageConfig(deps, credentialsSecret, file.storageId)
  const key = await requireStorageGateway(deps, config.kind).locateUpload(config, file.objectKey)
  if (!key) return null
  return fileStoredObject(
    deps,
    { from: 'download', file },
    { storageId: file.storageId, key, path: file.objectKey, name: file.fileName, sizeBytes: file.sizeBytes },
  )
}

/**
 * Files a download's file as its upload completes. A failure (such as TMDB being unreachable)
 * does not fail the upload: the scheduled backfill files it later.
 */
export async function fileCompletedUpload(
  deps: LibraryDeps,
  credentialsSecret: string,
  file: ArchivedFile,
): Promise<void> {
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
  deps: LibraryDeps,
  credentialsSecret: string,
  now = Date.now(),
): Promise<{ filed: number; failed: number }> {
  const counts = { filed: 0, failed: 0 }
  const uploads = deps.unfiledUploads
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
export async function removeLibraryFile(deps: LibraryDeps, fileId: string): Promise<void> {
  if (!(await deps.libraryCatalog.removeFile(fileId))) throw new ResourceNotFoundError('Media file not found.')
}

/** Plays a file of the media index: any signed-in member may play what the drive holds. */
export async function openIndexedFile(
  deps: LibraryDeps,
  credentialsSecret: string,
  input: { fileId: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<ArchivedFileStream> {
  const file = await deps.mediaFilesRepo.get(input.fileId)
  if (!file) throw new ResourceNotFoundError('File not found.')
  return openArchivedFile(deps, credentialsSecret, {
    storageId: file.storageId,
    objectKey: file.objectKey,
    range: input.range,
    method: input.method,
  })
}

/** How a Jellyfin client plays a stored file: a redirect to a storage link, or through the Worker. */
export async function storedFilePlayback(
  deps: LibraryDeps,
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
