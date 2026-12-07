/** Admin › Instance: settings an administrator keeps for the whole instance. */
export interface InstanceSettings {
  /** The origin people reach the instance at; `environment` when PUBLIC_APP_ORIGIN fixes it. */
  site: { origin: string | null; source: 'environment' | 'setting' | null }
  /** `available` when the Email Service binding is attached; mail goes out once `from` is set. */
  mail: { available: boolean; from: string | null }
  /** The instance's Trakt app; the client secret is never returned. */
  trakt: { clientId: string | null; configured: boolean }
  musicAutoTagging: boolean
  stremioLiveStreamLimit: number
  /** Minutes a download may stay paused before it is canceled. */
  pauseLimitMinutes: number
}

/** A merge patch for Admin › Instance: a field left out is kept, null clears it. */
export interface InstanceSettingsPatch {
  siteOrigin?: string
  mailFrom?: string | null
  trakt?: { clientId: string; clientSecret?: string } | null
  musicAutoTagging?: boolean
  stremioLiveStreamLimit?: number
  pauseLimitMinutes?: number
}

export const HOSTED_ATTACHMENT_STATUSES = ['pending', 'joined', 'failed'] as const
export type HostedAttachmentStatus = (typeof HOSTED_ATTACHMENT_STATUSES)[number]

export interface HostedAttachment {
  attachmentId: string
  status: HostedAttachmentStatus
  error?: string
  /** The ids of the nodes the cloud joined to the attachment (ADR 0014). */
  nodes?: string[]
  /** How many nodes the cloud wants joined to the attachment. */
  nodesWanted?: number
}

/**
 * Why a hosted download waits in the cloud's queue (ADR 0014): the account runs as many tasks as
 * its `hosted_download.concurrent_tasks`, or the cloud's node pool has no room.
 */
export const HOSTED_QUEUE_REASONS = ['account-limit', 'pool-full'] as const
export type HostedQueueReason = (typeof HOSTED_QUEUE_REASONS)[number]

/** The cloud service that gives an instance the hosted downloader. */
export const HOSTED_DOWNLOAD_SERVICE = 'hosted_download'

/** The administrator's view of this instance's license (ADR 0008 Contract 5). */
export interface InstanceLicense {
  /** The cloud's id for this instance, once it has registered. */
  instanceId?: string
  /** The cloud account the instance belongs to; absent while it is not connected (ADR 0011). */
  account?: { id: string; name: string }
  /** The cloud services the account may use, with their effective limits; a missing limit is unlimited. */
  services: CloudServiceGrant[]
  /** The license the last sync returned; absent for an instance without one. */
  license?: {
    id: string
    edition: string
    status: string
    entitlements: string[]
    limits: Record<string, number>
  }
  /** Why the cloud last refused to attach the hosted node; absent once it attaches. */
  hostedRefusal?: HostedRefusal
  /** Why provisioning the hosted node last failed, other than a refusal; absent once it attaches. */
  hostedFailure?: HostedFailure
  /** Where the administrator manages the account and its instances in the cloud; null until a sync names it. */
  manageUrl: string | null
  syncedAt?: string
}

/** A cloud service the instance's account may use (ADR 0011). */
export interface CloudServiceGrant {
  key: string
  limits: Record<string, number>
}

/** What an administrator starting a claim is shown: the code to approve in the cloud, and where. */
export interface InstanceClaim {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresAt: string
}

/** Why the cloud refuses the hosted-download attachment (ADR 0011). */
export const HOSTED_REFUSALS = ['account-required', 'quota-exhausted'] as const
export type HostedRefusal = (typeof HOSTED_REFUSALS)[number]

/** Why provisioning the hosted-download attachment failed, other than the cloud refusing it. */
export const HOSTED_FAILURES = ['cloud-unavailable', 'cloud-unauthorized', 'instance-claimed', 'attach-failed'] as const
export type HostedFailure = (typeof HOSTED_FAILURES)[number]

/** What a download's progress report changes; the rest of the download stays as it was. */
export interface LiveDownloadProgress {
  stage: 'downloading' | 'uploading' | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
}

/**
 * What the server pushes to signed-in browsers over `GET /api/live`. A progress event carries
 * the new numbers, which the page applies in place; every other event only says what changed,
 * and the page reads it again through the API.
 */
export type LiveEvent =
  | ({ type: 'download.progress'; id: string } & LiveDownloadProgress)
  | { type: 'download.changed'; id: string }
  | { type: 'request.changed' }
  | { type: 'storage-scan.changed'; id: string }
  | { type: 'downloader.changed'; id: string }
  | { type: 'inbox.changed' }
