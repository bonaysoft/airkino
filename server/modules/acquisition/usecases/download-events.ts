// What becomes of a download, published for the modules acquisition does not use (ADR 0025): the
// library files what a download archived, and the requests settle the request it fetches for.
import type { ArchivedFile } from '@server/kernel/domain/media-file'
import { defineEvent } from '@server/modules/platform'
import type { DownloadRecord } from '../ports'

/** A file a download archived to its storage, as `download.archived` carries it. */
export type ArchivedDownloadFile = {
  downloadId: string
  mediaKey: string
  releaseTitle: string | null
  infoHash: string | null
  storageId: string
  objectKey: string
  fileName: string
  contentType: string | null
  sizeBytes: number
  fileIdx: number | null
  category: string | null
}

/** A file of a download finished uploading to its storage. */
export const downloadArchived = defineEvent<ArchivedDownloadFile>('download.archived')

/** A download completed: every file it archives is in its storage. */
export const downloadCompleted = defineEvent<{
  downloadId: string
  /** The request it fetches for, a reference acquisition does not follow. */
  requestId: string | null
  releaseTitle: string | null
}>('download.completed')

/** A download failed. `title` names it for whoever is told: its release, or its result. */
export const downloadFailed = defineEvent<{
  downloadId: string
  requestId: string | null
  title: string
  error: string | null
}>('download.failed')

/** `download.archived` for a file a download archived. */
export function downloadArchivedOf(file: ArchivedFile): ReturnType<typeof downloadArchived> {
  return downloadArchived({ ...file, category: file.category ?? null })
}

/** `download.completed` for a download that completed. */
export function downloadCompletedOf(download: Pick<DownloadRecord, 'id' | 'requestId' | 'spec'>) {
  return downloadCompleted({
    downloadId: download.id,
    requestId: download.requestId,
    releaseTitle: download.spec.title ?? null,
  })
}

/** `download.failed` for a download that failed. */
export function downloadFailedOf(download: Pick<DownloadRecord, 'id' | 'requestId' | 'error' | 'spec' | 'resultName'>) {
  return downloadFailed({
    downloadId: download.id,
    requestId: download.requestId,
    title: download.spec.title ?? download.resultName ?? download.id,
    error: download.error,
  })
}
