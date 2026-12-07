export const JOB_KINDS = [
  'background_task',
  'subscription_check',
  'storage_scan',
  'event_delivery',
  'notification_test',
  'license_sync',
  'license_claim',
] as const
export const RECORDED_JOB_KINDS = [
  'notification_test',
  'license_sync',
  'license_claim',
] as const satisfies readonly (typeof JOB_KINDS)[number][]
export type JobKind = (typeof JOB_KINDS)[number]

export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
