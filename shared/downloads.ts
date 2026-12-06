/**
 * Where a download stands. A new status adds a value here and regenerates the migration (it is
 * in a `CHECK`). `queued` waits for a node, `submitting` and `submissionUnknown` are on their way
 * to it, the next five run on it, and the last three are finished.
 */
export const DOWNLOAD_STATUSES = [
  'queued',
  'submitting',
  'submissionUnknown',
  'submitted',
  'running',
  'pausing',
  'paused',
  'resuming',
  'completed',
  'failed',
  'canceled',
] as const
export type DownloadStatus = (typeof DOWNLOAD_STATUSES)[number]

/** The statuses a download no longer leaves. */
export const FINISHED_DOWNLOAD_STATUSES = [
  'completed',
  'failed',
  'canceled',
] as const satisfies readonly DownloadStatus[]

export function isDownloadFinished(status: DownloadStatus): boolean {
  return (FINISHED_DOWNLOAD_STATUSES as readonly DownloadStatus[]).includes(status)
}

/** What a download fetches: a release an indexer found, or a song a music source serves. */
export const DOWNLOAD_RESOURCE_KINDS = ['release', 'music_track'] as const
export type DownloadResourceKind = (typeof DOWNLOAD_RESOURCE_KINDS)[number]

/** Which half of its work a running download is in. */
export const DOWNLOAD_STAGES = ['downloading', 'uploading'] as const
export type DownloadStage = (typeof DOWNLOAD_STAGES)[number]
