/** What a job does. A new kind adds a value here and regenerates the migration (it is in a `CHECK`). */
export const JOB_KINDS = ['background_task', 'connector_sync', 'import_list_sync', 'storage_scan'] as const
export type JobKind = (typeof JOB_KINDS)[number]

/** A queued job waits for `runAfter`; a running one is held by a lease; the other two are finished. */
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
