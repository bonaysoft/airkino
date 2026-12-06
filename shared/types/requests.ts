import type { DownloadTaskStatus } from './acquisition'
import type { RequestKind } from './common'
import type { BookFormat } from './library'

/** A member's request for a playlist song's MusicBrainz recording, and where it stands. */
export interface MusicTrackRequest {
  id: string
  stage: RequestStage
}
/** The lifecycle of a request: a user asks, an administrator approves or rejects, a linked download completes it. */
export const REQUEST_STATUSES = ['pending', 'approved', 'completed', 'rejected'] as const

/** Groups of requests the lists filter by, besides their status. */
/** `authors`: the live follows of book authors. */
export const REQUEST_LIST_GROUPS = ['active', 'attention'] as const
export type RequestListGroup = (typeof REQUEST_LIST_GROUPS)[number]

/** A release found for a request, judged by the fulfilment rules (administrators). */
export interface RequestRelease {
  id: string
  title: string
  magnetUrl: string | null
  infoHash: string | null
  quality: string | null
  source: string | null
  hdr: string | null
  codec: string | null
  sizeBytes: number | null
  seeders: number | null
  indexer: string
  accepted: boolean
  rejection: string | null
  browserPlayable: boolean
}

/** Why an approved request has no download yet: no release passes the rules, or one could not start. */
export const REQUEST_FULFILMENT_STATES = ['waiting', 'failed'] as const
export type RequestFulfilmentState = (typeof REQUEST_FULFILMENT_STATES)[number]

/** Why automatic fulfilment has not started a download, as a code the web translates. */
export const FULFILMENT_MESSAGES = [
  'no-release',
  'not-released',
  'not-aired',
  'no-indexer',
  'indexers-unreachable',
  'no-downloader',
  'no-storage',
  'start-failed',
] as const
export type FulfilmentMessage = (typeof FULFILMENT_MESSAGES)[number]

/** Why the fulfilment rules turn a release down. */
export const REJECTION_REASONS = [
  'no-magnet',
  'wrong-title',
  'wrong-season',
  'excluded-word',
  'too-few-seeders',
  'too-large',
  'tier-not-wanted',
  'dubbed',
  'no-chinese-subtitles',
  'format-not-wanted',
] as const
export type RejectionReason = (typeof REJECTION_REASONS)[number]

/**
 * Where a request stands, as one value: waiting for approval, being searched, waiting for a
 * release, unable to start, downloading, in the library, or not approved.
 */
export const REQUEST_STAGES = [
  'pending',
  'searching',
  'waiting',
  'failed',
  'downloading',
  'completed',
  'rejected',
] as const
export type RequestStage = (typeof REQUEST_STAGES)[number]
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

export interface RequestDownload {
  id: string
  status: DownloadTaskStatus
  downloadedBytes: number
  totalBytes: number | null
}

export interface RequestSummary {
  id: string
  mediaKey: string
  kind: RequestKind
  seasonNumber: number | null
  /** A book asked for in one format; null for a book asked for whole, and for anything else. */
  bookFormat: BookFormat | null
  title: string
  year: string | null
  imageUrl: string | null
  status: RequestStatus
  /** Where the request stands, in one value. */
  stage: RequestStage
  rejectionReason: string | null
  requester: { id: string; name: string }
  download: RequestDownload | null
  /** The follow that requested it, when one did. */
  subscriptionId: string | null
  /** Why automatic fulfilment has not started a download yet. */
  fulfilmentMessage: FulfilmentMessage | null
  /**
   * With `no-release`: how many releases the last search found, and why the rules turned them
   * down, most common first. Null when the search found nothing or predates this record.
   */
  fulfilmentDetail: { found: number; rejections: RejectionReason[] } | null
  /** When the request is searched again, while it waits. */
  nextSearchAt: string | null
  /** A followed season: when its next episode airs (YYYY-MM-DD). */
  nextAirDate: string | null
  /** The release that fulfils it; administrators only. */
  release?: { title: string; grade: string | null } | null
  createdAt: string
  updatedAt: string
}

/** How many requests of each kind a member may make in seven days; null means no limit. */
export type WeeklyQuotas = Record<RequestKind, number | null>

export const NO_WEEKLY_QUOTAS: WeeklyQuotas = { movie: null, tv: null, music: null, book: null }

/** The problem details of a request refused because the member's weekly quota is used up. */
/** The extension members of a 409 request-already-open problem. */
export interface RequestAlreadyOpenProblem {
  /** The work's open request, which the client shows where it stands; null when it closed meanwhile. */
  openRequestId: string | null
}

export interface RequestQuotaProblem {
  kind: RequestKind
  limit: number
  /** When a request frees up as the oldest counted one leaves the seven-day window; null for a quota of 0. */
  retryAt: string | null
}

/** What a member's own request policy allows them: whether requests start at once, and their weekly quotas. */
export interface OwnRequestPolicy {
  autoApprove: boolean
  /** Each kind the member has a weekly quota for (none for an administrator). */
  weeklyQuotas: Partial<Record<RequestKind, OwnWeeklyQuota>>
}

export interface OwnWeeklyQuota {
  limit: number
  /** Requests of this kind still possible in the current seven days. */
  remaining: number
  /** When the next request frees up while none remain; null otherwise or for a quota of 0. */
  retryAt: string | null
}
