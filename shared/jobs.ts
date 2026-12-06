/** What a job does. A new kind adds a value here and regenerates the migration (it is in a `CHECK`). */
/**
 * What a job does: a run of a background task, a check of a member's subscriptions that a member
 * asked for or that is due (a connected account and its playlists, or one list), a storage scan, or
 * a subscriber of an event that failed and is run again (ADR 0025).
 */
export const JOB_KINDS = ['background_task', 'subscription_check', 'storage_scan', 'event_delivery'] as const
export type JobKind = (typeof JOB_KINDS)[number]

/** A queued job waits for `runAfter`; a running one is held by a lease; the other two are finished. */
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
