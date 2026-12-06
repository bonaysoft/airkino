// Files into the library (ADR 0024): every stored object, whether a download archived it or a
// storage scan found it, is placed by its media kind and filed in the one catalog that the web
// app's libraries and Jellyfin clients both read.

import type { ArchivedFile } from '@server/kernel/domain/media-file'
import { MetadataBusyError, ResourceConflictError, ResourceNotFoundError } from '@server/kernel/errors'
import { noteMetadataBusy } from '@server/modules/metadata'
import { defineEvent } from '@server/modules/platform'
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
 * The library filed a file a download archived (ADR 0025). The requests settle the request the
 * download fetches for on it, when the filing came after the download completed.
 */
export const fileFiled = defineEvent<{ fileId: string; downloadId: string }>('file.filed')

/**
 * Files a file a download archived (`download.archived`) and publishes `file.filed` when the
 * library now holds it. A failure (such as TMDB being unreachable) throws, so the filing is
 * retried from `jobs`; a busy AirMeta also holds the metadata cooldown. Safe to run twice: the
 * catalog keeps one file per stored object, and `file.filed` again finds its request settled.
 */
export async function fileDownloadedFile(
  deps: LibraryDeps,
  credentialsSecret: string,
  file: ArchivedFile,
): Promise<void> {
  try {
    const filed = await fileArchivedFile(deps, credentialsSecret, file)
    if (filed) await deps.events.publish(fileFiled({ fileId: filed.id, downloadId: file.downloadId }))
  } catch (error) {
    if (error instanceof MetadataBusyError) await noteMetadataBusy(deps, error, Date.now())
    console.warn(
      JSON.stringify({
        event: 'library_file.deferred',
        downloadId: file.downloadId,
        errorClass: error instanceof Error ? error.name : 'UnknownError',
      }),
    )
    throw error
  }
}

/**
 * Takes a file out of the library: the stored object stays, and the works above it leave the
 * libraries once nothing under them is held. A removed file is not filed again by acquisition's
 * refiling of unfiled uploads.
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
