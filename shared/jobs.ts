export const JOB_KINDS = ['background_task', 'subscription_check', 'storage_scan', 'event_delivery'] as const
export type JobKind = (typeof JOB_KINDS)[number]

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
