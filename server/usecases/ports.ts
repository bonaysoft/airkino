import type { MediaSchedule } from '@server/domain/calendar'
import type { StreamLayout } from '@server/domain/download-stream'
import type { ImportedItemState, ImportedStatus, ImportRequestState } from '@server/domain/imports'
import type { ArchivedFile } from '@server/domain/media-file'
import type { AlbumTrack } from '@server/domain/music-file'
import type { SubtitleCandidateInfo } from '@server/domain/subtitle-search'
import type { SourceTarget, SubtitleSourceCredentials, TmdbTitleRef } from '@server/modules/metadata'
import type { BackgroundTaskRun } from '@shared/background-tasks'
import type { RejectionSummary } from '@shared/fulfilment-rules'
import type { CloudAccount, CloudLicense, CloudLinks, CloudRegistrationKey, CloudService } from '@shared/settings'
import type {
  AuthorFollowFormat,
  BookAnnotationColor,
  BookFormat,
  ConnectorAuthChallenge,
  ConnectorAuthMode,
  ConnectorKind,
  ConnectorLoginPurpose,
  ConnectorStatus,
  ConnectorSyncJobStatus,
  ConnectorSyncResult,
  CreateDownloadInput,
  DownloaderInput,
  DownloaderKind,
  DownloadUploadPartGrant,
  DownloadUploadStatus,
  HealthStatus,
  HostedAttachment,
  HostedQueueReason,
  HostedRefusal,
  ImportListFrequency,
  ImportListProvider,
  ImportListSyncResult,
  ImportPolicy,
  IndexerInput,
  IndexerKind,
  IndexerMediaKind,
  IndexerSearchItem,
  LibraryKind,
  LibraryPageInput,
  LiveEvent,
  MediaFileMediaType,
  MediaFileQuality,
  MediaKind,
  MediaSearchItem,
  MusicAvailabilityReason,
  MusicCollectionDetails,
  MusicCollectionKind,
  MusicCollectionProvider,
  MusicCollectionSummary,
  MusicDownloadQuality,
  MusicDownloadStatus,
  MusicLibraryRelease,
  MusicLibraryTrack,
  MusicReleaseKind,
  MusicSourceStatus,
  NodePublicKey,
  PlaylistTitle,
  ReadingCard,
  RequestDownload,
  RequestFulfilmentState,
  RequestListGroup,
  RequestStatus,
  StorageCredentialsInput,
  StorageKind,
  StorageScanCollectionType,
  StorageScanFileGuess,
  StorageScanFileMatch,
  StorageScanFileMedia,
  StorageScanFileStatus,
  StorageScanStatus,
  SubscriptionMode,
  SubscriptionScope,
  SubscriptionSubject,
  SubtitleLanguage,
  SubtitleMissingItem,
  SubtitleSourceId,
} from '@shared/types'

/** Parsed connection settings for an external service configured by the user. */
export interface ConnectorConfig {
  endpoint: string
  credentials: Record<string, string>
  options: Record<string, string>
}

export interface DownloaderGateway {
  readonly supportedSourceTypes: ReadonlyArray<CreateDownloadInput['sourceType']>
  readonly supportsIdempotentSubmission?: boolean
  /** Submits a download to the remote downloader. Throws on rejection. */
  submit(
    config: ConnectorConfig,
    input: CreateDownloadInput,
    idempotencyKey?: string,
  ): Promise<{ externalTaskId: string | null }>
}

export class DownloadSubmissionRejectedError extends Error {}
export class DownloadSubmissionUnknownError extends Error {}
export class IndexerSearchError extends Error {}

export type DownloadStatus =
  | 'queued'
  | 'resolving'
  | 'waitingSource'
  | 'submitting'
  | 'submissionUnknown'
  | 'submitted'
  | 'running'
  | 'pausing'
  | 'paused'
  | 'resuming'
  | 'canceling'
  | 'completed'
  | 'failed'
  | 'canceled'

export interface DownloadSpec {
  sourceType: CreateDownloadInput['sourceType']
  uri: string
  title?: string
  category?: string
  targetSubdirectory?: string
  tags?: string[]
  targetFolder?: string
  /** A download started to stream a file: its node fetches that file's beginning first. */
  stream?: { fileIdx: number }
}

export interface DownloadRecord {
  id: string
  userId: string
  idempotencyKey: string
  requestHash: string
  resourceRef: string
  resourceKind: 'release' | 'music_track'
  resourceKey: string
  downloaderId: string
  storageId: string | null
  infoHash: string | null
  spec: DownloadSpec
  status: DownloadStatus
  stage: 'downloading' | 'uploading' | null
  externalTaskId: string | null
  downstreamStatus: string | null
  downstreamRevision: string | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
  resultObjectId: string | null
  resultName: string | null
  resultTargetFolder: string | null
  error: string | null
  suspensionCreatedAt: string | null
  cancellationCreatedAt: string | null
  legacyDownloadRecordId: string | null
  /** The node that claimed the download and runs it; null until one does (ADR 0014). */
  downloaderNodeId: string | null
  /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
  queueReason: HostedQueueReason | null
  /** Started without naming a downloader: the routing order chose it, and may move it while it waits in the cloud's queue. */
  autoRouted: boolean
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

/** A snapshot of the requested item, for display only. */
export interface RequestDisplay {
  title: string
  year: string | null
  imageUrl: string | null
}

export interface RequestRecord {
  id: string
  requestedByUserId: string
  requesterName: string
  mediaKey: string
  seasonNumber: number | null
  /** A book asked for in one format; null for a book asked for whole, in each format found. */
  bookFormat: BookFormat | null
  status: RequestStatus
  rejectionReason: string | null
  downloadId: string | null
  /** The linked download's state, read with the request. */
  download: RequestDownload | null
  /** Who owns the linked download: the requester, or the administrator who picked it. */
  downloadOwnerId: string | null
  display: RequestDisplay
  /** The follow that requested it, when one did (ADR 0022). */
  subscriptionId: string | null
  fulfilment: RequestFulfilmentState | null
  fulfilmentMessage: string | null
  /** With `no-release`: what the last search found and why the rules turned it down. */
  fulfilmentDetail: RejectionSummary | null
  lastSearchedAt: number | null
  nextSearchAt: number | null
  nextAirDate: string | null
  release: { title: string; indexerId: string | null; grade: string | null } | null
  createdAt: number
  updatedAt: number
}

export interface NewRequestRecord {
  id: string
  requestedByUserId: string
  mediaKey: string
  seasonNumber: number | null
  bookFormat?: BookFormat | null
  display: RequestDisplay
  createdAt: number
  /** `approved` when the requester's policy approves on their behalf. */
  status?: 'pending' | 'approved'
  /** The follow that requests it. */
  subscriptionId?: string | null
}

export { REQUEST_LIST_GROUPS } from '@shared/types'
export type { RequestListGroup }

export interface RequestFulfilmentPatch {
  fulfilment: RequestFulfilmentState | null
  fulfilmentMessage: string | null
  /** Cleared unless given: it describes the search this patch records. */
  fulfilmentDetail?: RejectionSummary | null
  lastSearchedAt: number | null
  nextSearchAt: number | null
  nextAirDate?: string | null
}

export interface RequestReleasePatch {
  title: string
  indexerId: string | null
  grade: string | null
  /** When the request is searched next: a followed season keeps being searched. */
  nextSearchAt: number | null
}

export interface RequestsRepo {
  /** Returns null when the work already has an open request. */
  create(input: NewRequestRecord): Promise<RequestRecord | null>
  get(id: string): Promise<RequestRecord | null>
  list(input: {
    requestedByUserId?: string
    status?: RequestStatus
    group?: RequestListGroup
    page: number
    pageSize: number
  }): Promise<{ items: RequestRecord[]; total: number }>
  /** Moves a request out of `from`; returns null when it is no longer in that state. */
  transition(
    id: string,
    from: RequestStatus,
    patch: { status: RequestStatus; rejectionReason?: string | null },
    now: number,
  ): Promise<RequestRecord | null>
  /**
   * Links an approved (or, for a followed season or an upgrade, a completed) request to the
   * download that fulfils it; the request is approved again until that download completes.
   */
  attachDownload(id: string, downloadId: string, now: number, release?: RequestReleasePatch): Promise<boolean>
  /** Records the outcome of an automatic search. */
  setFulfilment(id: string, patch: RequestFulfilmentPatch, now: number): Promise<void>
  /**
   * A follow ended: withdraws its requests that have not started downloading (pending, or
   * approved with no download or a finished one). Returns the ids withdrawn.
   */
  withdrawForSubscription(subscriptionId: string, now: number): Promise<string[]>
  /** Records that these open requests of the follower were made by the follow. */
  adoptForSubscription(subscriptionId: string, requestIds: readonly string[], now: number): Promise<void>
  /** Live approved or completed requests whose next search is due, oldest first. */
  listDue(now: number, limit: number): Promise<RequestRecord[]>
  /** Requests fulfilled since `since`, counted by the indexer their release came from. */
  countFulfilledByIndexerSince(since: number): Promise<Record<string, number>>
  /**
   * Completes the approved request fulfilled by this download, if any; returns the ids completed.
   * A season request stays open until the season has ended and every episode is held.
   */
  completeForDownload(downloadId: string, now: number): Promise<string[]>
  /** Moves the approved request fulfilled by one download to the download that retries it. */
  moveDownload(fromDownloadId: string, toDownloadId: string, now: number): Promise<void>
  /** The member's requests for these items, newest first; withdrawn ones only when asked. */
  listForRequester(
    requestedByUserId: string,
    mediaKeys: readonly string[],
    options?: { includeWithdrawn?: boolean },
  ): Promise<RequestRecord[]>
  /**
   * What a member sees of these works' requests (ADR 0022): each work's open request whoever made
   * it, then the member's own closed ones, each newest first. Artist and author follows are left out.
   */
  listForItems(viewerUserId: string, mediaKeys: readonly string[]): Promise<RequestRecord[]>
  /**
   * Every open (pending or approved) request of the library whose item key starts with one of the
   * prefixes, so an artist's or an author's page can mark the works being got.
   */
  listOpenByKeyPrefix(prefixes: readonly string[]): Promise<RequestRecord[]>
  /** Live requests the given downloads fulfil. */
  listByDownloads(downloadIds: readonly string[]): Promise<RequestRecord[]>
  /** When the requester made their live requests since `since` that were not rejected, with what they asked for. */
  listMadeSince(requestedByUserId: string, since: number): Promise<Array<{ mediaKey: string; createdAt: number }>>
  /** How many live requests each user made since `since`, by user id. */
  countMadeSinceByUser(since: number): Promise<Map<string, number>>
  /** Withdraws the requester's own request while it is in one of `statuses`. */
  withdraw(id: string, requestedByUserId: string, now: number, statuses?: readonly RequestStatus[]): Promise<boolean>
}

export interface DownloadsRepo {
  findByIdempotency(userId: string, key: string): Promise<DownloadRecord | null>
  create(record: DownloadRecord): Promise<boolean>
  get(userId: string, id: string): Promise<DownloadRecord | null>
  /** A download of any user, by id. Callers decide who may see it. */
  findById(id: string): Promise<DownloadRecord | null>
  /** Release downloads of any user for these media keys whose status is one of `statuses`, newest first. */
  listForMedia(mediaKeys: readonly string[], statuses: readonly DownloadStatus[]): Promise<DownloadRecord[]>
  /** A download of any user that runs on the given (shared) downloader. */
  getAssigned(downloaderId: string, id: string): Promise<DownloadRecord | null>
  /** Automatically routed downloads of the downloader that wait in the cloud's queue, unclaimed, oldest first. */
  listAutoRoutedInQueue(downloaderId: string, limit: number): Promise<DownloadRecord[]>
  /** Downloads of any user paused (or pausing) since before `before`, longest paused first. */
  listPausedBefore(before: string, limit: number): Promise<DownloadRecord[]>
  listReconciliationCandidates(limit: number): Promise<DownloadRecord[]>
  list(
    userId: string,
    input: { status?: DownloadStatus; page: number; pageSize: number },
  ): Promise<{ items: DownloadRecord[]; total: number }>
  update(
    userId: string,
    id: string,
    expectedUpdatedAt: string,
    patch: Partial<DownloadRecord>,
  ): Promise<DownloadRecord | null>
  delete(userId: string, id: string, expectedUpdatedAt: string): Promise<boolean>
  /** The user's downloads whose idempotency key starts with `prefix`, newest first, optionally of some statuses. */
  listByIdempotencyPrefix(
    userId: string,
    prefix: string,
    statuses?: readonly DownloadStatus[],
  ): Promise<DownloadRecord[]>
  /** Downloads of any user that run on the node, of these statuses. */
  listOnNode(downloaderNodeId: string, statuses: readonly DownloadStatus[]): Promise<DownloadRecord[]>
  /** Fails every unfinished download on the downloader with the error, and returns them. */
  failUnfinished(downloaderId: string, error: string, now: string): Promise<DownloadRecord[]>
  /**
   * Every user's downloads, newest first, for administrators: of some statuses, on one
   * downloader, or asked for by one user (a linked request's requester, else the owner).
   */
  listAll(
    filter: AdminDownloadFilter & { statuses?: readonly DownloadStatus[]; page: number; pageSize: number },
  ): Promise<{ items: OwnedDownloadRecord[]; total: number }>
  /** A download of any user, by id, with its owner's name. */
  findOwnedById(id: string): Promise<OwnedDownloadRecord | null>
  /** How many of every user's downloads have each status, under the same filter. */
  countByStatus(filter: AdminDownloadFilter): Promise<Partial<Record<DownloadStatus, number>>>
  /** Per downloader: its unfinished downloads, their speed, and bytes fetched by downloads active since `since`. */
  activityByDownloader(since: string): Promise<DownloaderActivityRecord[]>
}

export interface AdminDownloadFilter {
  downloaderId?: string
  requesterId?: string
}

/** A download with the name of the user who owns it. */
export interface OwnedDownloadRecord extends DownloadRecord {
  ownerName: string
}

export interface DownloaderActivityRecord {
  downloaderId: string
  activeCount: number
  unfinishedCount: number
  downloadBps: number
  weekBytes: number
}

export interface TorrentSnapshotRecord {
  id: string
  userId: string
  mediaKey: string
  item: IndexerSearchItem
  createdAt: string
  expiresAt: string
}

export interface TorrentSnapshotsRepo {
  saveMany(records: TorrentSnapshotRecord[]): Promise<void>
  get(userId: string, id: string, now: string): Promise<TorrentSnapshotRecord | null>
  deleteExpired(now: string, limit: number): Promise<number>
  saveQuery(record: {
    id: string
    userId: string
    querySignature: string
    items: IndexerSearchItem[]
    expiresAt: string
  }): Promise<void>
  getQuery(
    userId: string,
    id: string,
    now: string,
  ): Promise<{ id: string; querySignature: string; items: IndexerSearchItem[]; expiresAt: string } | null>
}

export interface IndexerSearchInput {
  query: string
  searchType?: 'search' | 'audiosearch' | 'booksearch'
  categories?: number[]
  title?: string
  year?: string
  aliases?: string[]
  kind?: 'movie' | 'tv'
  imdbId?: string
  tmdbId?: number
  tvdbId?: number
}

export type ResolvedDownloadSource = Pick<CreateDownloadInput, 'uri' | 'sourceType'>

export interface IndexerGateway {
  search(config: ConnectorConfig, input: IndexerSearchInput): Promise<IndexerSearchItem[]>
  /** Throws when the indexer is unreachable or misconfigured. */
  probe(config: ConnectorConfig): Promise<void>
  /** Whether the given download URL is served through this indexer instance. */
  matchesDownloadUrl(config: ConnectorConfig, uri: string): boolean
  /** Resolves an indexer proxy download URL to a direct source, null when unresolvable. */
  resolveDownloadSource(config: ConnectorConfig, uri: string): Promise<ResolvedDownloadSource | null>
}

export class IndexerNotConfiguredError extends Error {
  constructor() {
    super('No enabled indexers are configured.')
    this.name = 'IndexerNotConfiguredError'
  }
}

export type ConnectorHealthStatus = 'unknown' | 'online' | 'offline'

export interface ConnectorHealthPatch {
  status: 'online' | 'offline'
  message: string
  checkedAt: string
}

export interface DownloaderRecord {
  id: string
  description: string | null
  kind: DownloaderKind
  config: ConnectorConfig
  enabled: boolean
  healthStatus: ConnectorHealthStatus
  healthMessage: string | null
  healthCheckedAt: string | null
  /** The most recently joined of its nodes, or null before a node joins. */
  node: DownloaderNodeRecord | null
  /** Every node joined to it, oldest first: one for a node downloader, several for the hosted one (ADR 0014). */
  nodes: DownloaderNodeRecord[]
  /** The hosted downloader's attachment in the cloud; null for any other downloader. */
  attachment: HostedAttachment | null
  createdAt: string
  updatedAt: string
}

/** A node key joined to a downloader. */
export interface DownloaderNodeRecord {
  id: string
  publicKey: NodePublicKey
  keyThumbprint: string
  nodeName: string | null
  agentVersion: string | null
  /** The node's `GOOS/GOARCH`, as it reported when it joined or last said hello. */
  platform: string | null
  joinedAt: string
  /** When the node was last heard from, as its session opened or closed. */
  lastSeenAt: string | null
}

/** What a node's session tells about it as it opens (hello) or closes. */
export interface DownloaderNodePresence {
  /** The node whose session opened or closed; absent for a session opened with a legacy agent token. */
  nodeId?: string | null
  online: boolean
  at: string
  agentVersion?: string | null
  platform?: string | null
}

/** Downloaders are instance-wide; only administrators manage them. */
/** A run of failed health checks on one node, storage or indexer, kept on its own row. */
export interface FailureStreak {
  failures: number
  /** The administrators were told about this run. */
  alerted: boolean
}

export interface FailureStreaks {
  /**
   * Records one health check: a pass ends the run of failures, a failure adds one to it. Returns
   * the run as it stands, or null when the row is gone.
   */
  recordHealthCheck(id: string, ok: boolean): Promise<FailureStreak | null>
  markFailureAlerted(id: string): Promise<void>
}

export interface DownloadersRepo extends FailureStreaks {
  list(): Promise<DownloaderRecord[]>
  get(id: string): Promise<DownloaderRecord | null>
  getEnabled(id: string): Promise<DownloaderRecord | null>
  listEnabled(): Promise<DownloaderRecord[]>
  create(input: DownloaderInput): Promise<DownloaderRecord>
  update(id: string, input: DownloaderInput, expectedUpdatedAt: string): Promise<DownloaderRecord | null>
  delete(id: string, expectedUpdatedAt: string): Promise<boolean>
  setHealth(id: string, health: ConnectorHealthPatch): Promise<DownloaderRecord | null>
  /** Records a joined node's session opening or closing: when, its version and platform, and its health. */
  recordNodePresence(id: string, presence: DownloaderNodePresence): Promise<void>
  /** Stores a join code's hash for the downloader and revokes its unused codes, at once. */
  issueJoinCode(input: {
    id: string
    downloaderId: string
    codeHash: string
    expiresAt: number
    now: number
  }): Promise<void>
  /** The downloader a live, unused, unexpired code belongs to; null for any other code. */
  findJoinCode(codeHash: string, now: number): Promise<{ id: string; downloaderId: string } | null>
  /**
   * Consumes the code and joins the node key to its downloader. With `replace`, the key
   * replaces the downloader's other nodes; otherwise it joins beside them. A key joined
   * there already is joined again. Returns null when the code was consumed, revoked or
   * expired meanwhile.
   */
  bindNode(input: {
    joinCodeId: string
    downloaderId: string
    node: DownloaderNodeRecord
    replace: boolean
    now: number
  }): Promise<DownloaderRecord | null>
  /**
   * Binds the node key to a downloader that has none and replaces its
   * credentials (dropping the legacy agent token), at once. Returns null when
   * the downloader changed since `expectedUpdatedAt` or has a node key.
   */
  exchangeAgentToken(input: {
    downloaderId: string
    expectedUpdatedAt: string
    credentials: Record<string, string>
    node: DownloaderNodeRecord
  }): Promise<DownloaderRecord | null>
  /** The hosted downloader, enabled or not; an instance has at most one. */
  getHosted(): Promise<DownloaderRecord | null>
  /** Creates the enabled hosted downloader unless one exists, and returns the one that does. */
  ensureHosted(input: { description: string; now: string }): Promise<DownloaderRecord>
  /** Enables the hosted downloader and records its attachment. */
  provisionHosted(id: string, attachment: HostedAttachment | null, now: string): Promise<DownloaderRecord | null>
  /**
   * Disables the hosted downloader, forgets its node key and attachment and
   * revokes its unused join codes, at once.
   */
  revokeHosted(id: string, now: number): Promise<DownloaderRecord | null>
}

/** This instance's registration with the cloud (ADR 0008 Contract 5). */
/** Hosted-download traffic this instance metered, per UTC month (ADR 0010). */
export interface HostedUsageRecord {
  period: string
  downloadedBytes: number
  uploadedBytes: number
}

export interface HostedUsageRepo {
  get(period: string): Promise<HostedUsageRecord>
  /** Adds to a month's counters, creating the month at zero. */
  add(period: string, input: { downloadedBytes: number; uploadedBytes: number; now: number }): Promise<void>
}

/** The instance, its account, the services the account may use and its license, as the cloud's sync returns them (ADR 0011). */
export interface CloudSync {
  instanceId: string
  account: CloudAccount | null
  services: CloudService[]
  /** The cloud's pages for this instance; null when the cloud sent none. */
  links: CloudLinks | null
  license: CloudLicense | null
}

/** What the cloud answers a claim with: the code an account holder approves in the cloud, and where (RFC 8628 style). */
export interface CloudClaim {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
}

/** The instance's Ed25519 key as a private JWK, and its RFC 7638 thumbprint. */
export type InstanceKey = CloudRegistrationKey

/**
 * The cloud as Airkino consumes it (ADR 0008, ADR 0011): registration, claims, license sync and
 * hosted-download attachments, each authenticated by a DPoP proof of the instance key alone.
 */
export interface Cloud {
  generateKey(): Promise<InstanceKey>
  register(key: InstanceKey, input: { instanceUrl: string; version: string }): Promise<{ instanceId: string }>
  /**
   * Starts a claim an account holder approves in the cloud. Throws CloudUnauthorizedError when
   * The cloud does not know the key, and CloudRefusedError `instance-claimed` when it belongs to an account.
   */
  claim(key: InstanceKey): Promise<CloudClaim>
  /** Throws CloudUnauthorizedError when the cloud does not know the key. */
  sync(key: InstanceKey, input: { instanceUrl: string; version: string }): Promise<CloudSync>
  /** Throws CloudRefusedError `account-required` or `quota-exhausted` when the cloud refuses it. */
  attach(
    key: InstanceKey,
    serviceEndpoint: string,
    input: { instanceUrl: string; joinUrl: string; downloaderId: string; joinCode?: string },
  ): Promise<HostedAttachment>
  /**
   * Submits a hosted task to the cloud's queue by its ids alone (ADR 0014). Submitting a
   * download again returns its current state.
   */
  submitTask(key: InstanceKey, task: HostedTaskRef): Promise<HostedTaskState>
  /** Queues a paused hosted task again, pinned to the node that holds its data. */
  resumeTask(key: InstanceKey, task: HostedTaskRef): Promise<HostedTaskState>
  /** Withdraws a queued hosted task; a running one is canceled through its node instead. */
  withdrawTask(key: InstanceKey, task: HostedTaskRef): Promise<void>
}

/** A hosted task as the cloud knows it: the download, under the attachment of the service at `serviceEndpoint`. */
export interface HostedTaskRef {
  serviceEndpoint: string
  attachmentId: string
  downloadId: string
}

/** Where a submitted hosted task stands: waiting in the queue, and why, or about to start on a node. */
export interface HostedTaskState {
  downloadId: string
  status: 'queued' | 'starting'
  reason?: HostedQueueReason
}

/** Where this instance licenses itself; absent when no cloud is configured. */
export interface Licensing {
  cloud: Cloud
  /** This instance's public origin, the `instanceUrl` the cloud registers it with. */
  instanceUrl: string
  version: string
}

/** Why the cloud refuses a claim or an attachment (ADR 0011). */
export type CloudRefusal = HostedRefusal | 'instance-claimed'

/** The cloud refused the call for a reason the administrator can act on. */
export class CloudRefusedError extends Error {
  constructor(
    readonly reason: CloudRefusal,
    message: string,
  ) {
    super(message)
    this.name = 'CloudRefusedError'
  }
}

/** The cloud does not know the instance key, so the instance registers again. */
export class CloudUnauthorizedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CloudUnauthorizedError'
  }
}

/** The cloud could not be reached, or answered with an error other than an unknown key. */
export class CloudUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CloudUnavailableError'
  }
}

/** A verified DPoP proof (RFC 9449) by a node key. */
export interface NodeProof {
  publicKey: NodePublicKey
  keyThumbprint: string
  jti: string
  iat: number
}

/** Verifies a DPoP proof's signature and claims against the request it accompanies. */
export interface NodeProofVerifier {
  /** Throws InvalidNodeProofError when the proof is missing, malformed, stale or for another request. */
  verify(proof: string | undefined, request: { method: string; url: string }): Promise<NodeProof>
}

/** Remembers each accepted DPoP proof until it expires, so none is accepted twice. */
export interface ProofReplayRepo {
  /** False when this issuer already accepted the proof's jti for this key. */
  record(issuer: string, proofJti: string, keyThumbprint: string, expiresAt: string, now: string): Promise<boolean>
}

export class InvalidNodeProofError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'InvalidNodeProofError'
  }
}

export interface IndexerRecord {
  id: string
  description: string | null
  kind: IndexerKind
  config: ConnectorConfig
  enabled: boolean
  healthStatus: ConnectorHealthStatus
  healthMessage: string | null
  healthCheckedAt: string | null
  priority: number
  mediaKinds: IndexerMediaKind[]
  createdAt: string
  updatedAt: string
}

export interface IndexerCheckInput {
  indexerId: string
  kind: 'probe' | 'search'
  checkedAt: number
  ok: boolean
  latencyMs: number
  resultCount?: number | null
  message?: string | null
}

export interface IndexerChecksRepo {
  add(input: IndexerCheckInput): Promise<void>
  /** Checks of every indexer since `since`, oldest first. */
  listSince(since: number): Promise<Array<Required<IndexerCheckInput>>>
  deleteBefore(before: number): Promise<void>
}

export interface IndexersRepo extends FailureStreaks {
  list(): Promise<IndexerRecord[]>
  get(id: string): Promise<IndexerRecord | null>
  listEnabled(): Promise<IndexerRecord[]>
  create(input: IndexerInput): Promise<IndexerRecord>
  update(id: string, input: IndexerInput, expectedUpdatedAt: string): Promise<IndexerRecord | null>
  delete(id: string, expectedUpdatedAt: string): Promise<boolean>
  setHealth(id: string, health: ConnectorHealthPatch): Promise<IndexerRecord | null>
}

export interface LibraryRecord {
  id: string
  userId: string | null
  mediaKey: string
  kind: LibraryKind
  tmdbId: number | null
  savedAt: string | null
  watchedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface LibraryStatePatch {
  savedAt: string | null
  watchedAt: string | null
  updatedAt: string
}

export interface LibraryRepo {
  get(userId: string, mediaKey: string): Promise<LibraryRecord | null>
  listAll(userId: string): Promise<LibraryRecord[]>
  /** Distinct saved or watched movies and series across all users, for background calendar refresh. */
  listAllActiveCalendarTitles?(): Promise<Array<{ mediaKey: string; kind: MediaKind; tmdbId: number }>>
  listPage(
    userId: string,
    filter: Pick<LibraryPageInput, 'kind' | 'status' | 'onlyInLibrary' | 'orderBy'>,
    page: number,
    pageSize: number,
  ): Promise<{ rows: LibraryRecord[]; total: number }>
  insert(record: LibraryRecord): Promise<void>
  setStates(userId: string, mediaKey: string, patch: LibraryStatePatch): Promise<LibraryRecord | null>
  delete(userId: string, mediaKey: string): Promise<boolean>
}

export interface ConnectorRecord {
  id: string
  userId: string
  kind: ConnectorKind
  externalAccountId: string
  displayName: string
  avatarUrl: string | null
  settings: Record<string, string>
  credentialsEncrypted: string | null
  status: ConnectorStatus
  enabled: boolean
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ConnectorSyncResult | null
  createdAt: string
  updatedAt: string
}

export interface ConnectorsRepo {
  list(userId: string): Promise<ConnectorRecord[]>
  get(userId: string, id: string): Promise<ConnectorRecord | null>
  findByKind(userId: string, kind: ConnectorKind): Promise<ConnectorRecord | null>
  listEnabled(): Promise<ConnectorRecord[]>
  save(
    userId: string,
    kind: ConnectorKind,
    input: Omit<
      ConnectorRecord,
      'id' | 'userId' | 'kind' | 'lastSyncedAt' | 'lastError' | 'lastResult' | 'createdAt' | 'updatedAt'
    >,
  ): Promise<ConnectorRecord>
  updateState(
    userId: string,
    id: string,
    input: { enabled?: boolean; status?: ConnectorStatus; settings?: Record<string, string> },
    expectedUpdatedAt?: string,
  ): Promise<ConnectorRecord | null>
  delete(userId: string, id: string, expectedUpdatedAt: string): Promise<boolean>
  markSynced(id: string, result: ConnectorSyncResult | null, error: string | null): Promise<void>
  /** Replaces the encrypted session, such as after a token refresh. */
  updateCredentials(id: string, credentialsEncrypted: string): Promise<void>
}

export interface ConnectorLoginAttemptRecord {
  id: string
  userId: string
  kind: string
  purpose: ConnectorLoginPurpose
  method: string
  stateEncrypted: string | null
  challenge: ConnectorAuthChallenge | null
  status: 'pending' | 'connected' | 'expired'
  expiresAt: string
  createdAt: string
  updatedAt: string
  responseHash?: string | null
  responseSubmittedAt?: string | null
}

export interface ConnectorLoginAttemptsRepo {
  create(record: ConnectorLoginAttemptRecord): Promise<void>
  get(userId: string, id: string): Promise<ConnectorLoginAttemptRecord | null>
  update(
    userId: string,
    id: string,
    patch: Partial<
      Pick<
        ConnectorLoginAttemptRecord,
        'stateEncrypted' | 'challenge' | 'status' | 'expiresAt' | 'updatedAt' | 'responseHash' | 'responseSubmittedAt'
      >
    >,
  ): Promise<ConnectorLoginAttemptRecord | null>
}

/** An instance music source, with its encrypted sign-in. Instants are epoch milliseconds. */
export interface MusicSourceRecord {
  id: string
  platform: string
  externalAccountId: string
  displayName: string
  avatarUrl: string | null
  credentialsEncrypted: string
  status: MusicSourceStatus
  enabled: boolean
  priority: number
  healthMessage: string | null
  healthCheckedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface MusicSourcesRepo {
  /** Live sources, in priority order. */
  list(): Promise<MusicSourceRecord[]>
  get(id: string): Promise<MusicSourceRecord | null>
  findByPlatform(platform: string): Promise<MusicSourceRecord | null>
  /** Signs a platform's account in: the live source of the platform takes the new account, or a new one is made. */
  save(input: {
    id: string
    platform: string
    externalAccountId: string
    displayName: string
    avatarUrl: string | null
    credentialsEncrypted: string
    now: number
  }): Promise<MusicSourceRecord>
  update(
    id: string,
    patch: Partial<Pick<MusicSourceRecord, 'enabled' | 'priority' | 'status' | 'healthMessage' | 'healthCheckedAt'>>,
    now: number,
  ): Promise<MusicSourceRecord | null>
  /** Soft delete. */
  delete(id: string, now: number): Promise<boolean>
}

export interface ConnectorSyncJobRecord {
  id: string
  userId: string
  connectorId: string
  idempotencyKey: string
  requestHash: string
  status: ConnectorSyncJobStatus
  result: ConnectorSyncResult | null
  error: string | null
  leaseOwner: string | null
  leaseExpiresAt: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

export interface ConnectorSyncJobsRepo {
  findByIdempotency(userId: string, key: string): Promise<ConnectorSyncJobRecord | null>
  listQueued(limit: number): Promise<ConnectorSyncJobRecord[]>
  create(record: ConnectorSyncJobRecord): Promise<boolean>
  get(userId: string, id: string): Promise<ConnectorSyncJobRecord | null>
  claim(id: string, leaseOwner: string, now: string, leaseExpiresAt: string): Promise<boolean>
  renew(id: string, leaseOwner: string, now: string, leaseExpiresAt: string): Promise<boolean>
  requeue(id: string, leaseOwner: string): Promise<void>
  complete(id: string, leaseOwner: string, result: ConnectorSyncResult, completedAt: string): Promise<boolean>
  fail(id: string, leaseOwner: string, error: string, completedAt: string): Promise<boolean>
}

export interface MusicCollectionRecord extends MusicCollectionSummary {
  userId: string
  connectorId: string | null
  /** Whether the playlist requests its matched songs as the member. */
  automaticRequests: boolean
  requestsCheckedAt: string | null
}

export interface MusicReleaseInput extends Omit<MusicLibraryRelease, 'id' | 'discNumber' | 'trackNumber'> {
  discNumber: number | null
  trackNumber: number | null
  metadataUpdatedAt?: string | null
}

export interface MusicTrackInput
  extends Omit<
    MusicLibraryTrack,
    | 'id'
    | 'position'
    | 'addedAt'
    | 'downloadStatus'
    | 'downloadReason'
    | 'downloadProviderCode'
    | 'downloadCheckedAt'
    | 'request'
    | 'release'
    | 'musicbrainz'
  > {
  release: MusicReleaseInput | null
  addedAt?: string | null
}

export interface MusicReleaseMetadata {
  provider: string
  externalId: string
  title: string
  artists: string[]
  releaseDate: string | null
  releaseType: MusicReleaseKind
  providerReleaseType: string | null
  coverUrl: string | null
  updatedAt: string
}

export type MusicTrackRecord = Omit<
  MusicLibraryTrack,
  | 'position'
  | 'addedAt'
  | 'downloadStatus'
  | 'downloadReason'
  | 'downloadProviderCode'
  | 'downloadCheckedAt'
  | 'request'
>

export type MusicAvailabilityProviderDetails = Record<string, string | number | boolean | null>

export interface MusicTrackAvailabilityUpdate {
  trackId: string
  status: MusicDownloadStatus
  reason: MusicAvailabilityReason | null
  providerCode: string | null
  providerDetails: MusicAvailabilityProviderDetails
  checkedAt: string | null
}

export interface MusicCollectionsRepo {
  listLibrary(userId: string, kind: 'playlist' | 'album'): Promise<MusicCollectionSummary[]>
  listForConnector(userId: string, connectorId: string): Promise<MusicCollectionSummary[]>
  get(userId: string, id: string): Promise<MusicCollectionRecord | null>
  getDetails(userId: string, id: string): Promise<MusicCollectionDetails | null>
  getLibraryTrack(userId: string, id: string, releaseId?: string | null): Promise<MusicTrackRecord | null>
  getTrack(id: string): Promise<MusicTrackRecord | null>
  getTrackByMediaKey(mediaKey: string, releaseId?: string | null): Promise<MusicTrackRecord | null>
  find(userId: string, provider: MusicCollectionProvider, externalId: string): Promise<MusicCollectionRecord | null>
  upsert(
    userId: string,
    input: {
      connectorId: string | null
      kind: MusicCollectionKind
      provider: MusicCollectionProvider
      externalId: string
      title: string
      description: string | null
      coverUrl: string | null
      coverRetryAt?: number
      ownerName: string | null
      trackCount: number
      libraryAddedAt: string | null
      remoteUpdatedAt: string | null
      lastSyncedAt: string | null
    },
  ): Promise<MusicCollectionRecord>
  setLibraryAdded(userId: string, id: string, libraryAddedAt: string | null): Promise<MusicCollectionRecord | null>
  setLibrarySelections(
    userId: string,
    connectorId: string,
    selectedCollectionIds: string[],
    updatedAt: string,
  ): Promise<void>
  updateSnapshot(
    userId: string,
    id: string,
    input: { trackCount: number; lastSyncedAt: string },
  ): Promise<MusicCollectionRecord | null>
  replaceTracks(collectionId: string, tracks: MusicTrackInput[]): Promise<void>
  setAutomaticRequests(userId: string, id: string, enabled: boolean, now: string): Promise<MusicCollectionRecord | null>
  markRequestsChecked(id: string, checkedAt: string): Promise<void>
  /** Every playlist with automatic requests on. */
  listWithAutomaticRequests(): Promise<MusicCollectionRecord[]>
  listReleaseMetadata(provider: string, externalIds: string[], staleBefore: string): Promise<MusicReleaseMetadata[]>
  /** Songs of synced playlists from a platform the source has not checked since `staleBefore`. */
  listTracksForAvailabilityCheck(
    musicSourceId: string,
    platform: string,
    staleBefore: string,
    limit: number,
  ): Promise<MusicTrackRecord[]>
  setTrackAvailabilities(musicSourceId: string, updates: MusicTrackAvailabilityUpdate[]): Promise<void>
  clearTrackAvailabilities(musicSourceId: string): Promise<void>
  deleteMissingConnectorCollections(connectorId: string, externalIds: string[]): Promise<void>
  delete(userId: string, id: string): Promise<boolean>
  /**
   * Connector songs in a member's library to look up on MusicBrainz: those never looked up, then
   * those not found there and last looked up before `staleBefore`.
   */
  listTracksToMatch(staleBefore: string, limit: number): Promise<MusicTrackRecord[]>
  setMusicBrainzMatch(
    trackId: string,
    match: { recordingKey: string | null; albumKey: string | null; checkedAt: string },
  ): Promise<void>
  /**
   * Saves a song a music connector's search found for a MusicBrainz recording, tied to that
   * recording and its album, and returns it; a song already saved is updated.
   */
  saveSourceTrack(
    input: Omit<MusicTrackInput, 'release'>,
    match: { recordingKey: string; albumKey: string; checkedAt: string },
  ): Promise<MusicTrackRecord>
}

export interface MusicDownloadKeyRecord {
  id: string
  keyHash: string
  userId: string
  /** Null only on keys that expired before music sources existed. */
  musicSourceId: string | null
  trackId: string
  downloaderId: string
  quality: MusicDownloadQuality
  resourceEncrypted?: string | null
  expiresAt: string
  revokedAt: string | null
  createdAt: string
}

export interface DispatchLaneRecord {
  key: string
  leaseOwner: string | null
  leaseExpiresAt: string | null
  nextAllowedAt: string | null
  updatedAt: string
}

export interface DispatchLanesRepo {
  acquire(
    key: string,
    owner: string,
    acquiredAt: string,
    leaseExpiresAt: string,
  ): Promise<{ lane: DispatchLaneRecord; acquired: boolean }>
  release(key: string, owner: string, nextAllowedAt: string, releasedAt: string): Promise<void>
}

export interface DownloadReconciliationQueue {
  enqueue(input: { userId: string; downloadId: string }, delaySeconds?: number): Promise<void>
}

export interface ConnectorSyncQueue {
  enqueue(input: { userId: string; connectorId: string; jobId: string }): Promise<void>
}

export interface MusicDownloadKeysRepo {
  create(record: MusicDownloadKeyRecord): Promise<void>
  getByHash(keyHash: string): Promise<MusicDownloadKeyRecord | null>
  revoke(id: string, revokedAt: string): Promise<void>
}

export interface TitleSummaryRecord {
  mediaKey: string
  language: string
  isArtworkLocalized: boolean
  summary: MediaSearchItem | null
  readAt: number
  retryAt: number
}

type TitleSummaryLocale = Pick<TitleSummaryRecord, 'language' | 'isArtworkLocalized'>

export interface TitleSummariesRepo {
  list(locale: TitleSummaryLocale, keys: string[]): Promise<TitleSummaryRecord[]>
  /** Claim titles whose snapshot is missing or expired and whose lease or retry time has elapsed. */
  claim(
    locale: TitleSummaryLocale,
    keys: string[],
    freshSince: number,
    now: number,
    leaseUntil: number,
  ): Promise<string[]>
  /** A leased result can only replace the claim it came from. */
  save(records: TitleSummaryRecord[], leaseUntil?: number): Promise<void>
}

export interface CalendarScheduleRecord {
  key: string
  /** Null when the last read failed and no previous schedule was kept. */
  schedule: MediaSchedule | null
  updatedAt: number
  /** Epoch ms before which a failed schedule is not read again; 0 after a successful read. */
  retryAt: number
  /** Consecutive failed reads since the last success; 0 after a successful read. */
  failureCount: number
}

export interface CalendarSchedulesRepo {
  list(keys: string[]): Promise<CalendarScheduleRecord[]>
  save(records: CalendarScheduleRecord[]): Promise<void>
}

/** How a followed subject is shown, as it was when followed. */
export interface SubscriptionDisplay {
  title: string
  subtitle: string | null
  imageUrl: string | null
}

/** A member's follow of an artist, an author or a series (ADR 0022). */
export interface SubscriptionRecord {
  id: string
  userId: string
  subject: SubscriptionSubject
  subjectKey: string
  mode: SubscriptionMode
  scope: SubscriptionScope | null
  bookFormats: AuthorFollowFormat | null
  /** The works the follow has handled (a series' season numbers); null before its first check. */
  known: string[] | null
  newCount: number
  display: SubscriptionDisplay
  nextCheckAt: number | null
  checkedAt: number | null
  createdAt: number
  endedAt: number | null
}

/** A follow due for its check, with whether its follower is an administrator (no approval, no quota). */
export interface DueSubscriptionRecord extends SubscriptionRecord {
  followerIsAdmin: boolean
}

export interface SubscriptionsRepo {
  /** The member's follows, of one kind when given: live ones first, newest first. */
  listForUser(userId: string, subject?: SubscriptionSubject): Promise<SubscriptionRecord[]>
  /** Every live follow of one kind, across members. */
  listLive(subject: SubscriptionSubject, limit: number): Promise<SubscriptionRecord[]>
  get(userId: string, subjectKey: string): Promise<SubscriptionRecord | null>
  /**
   * Adds the follow. Following again a subject already followed changes its settings; one that
   * had ended starts again with nothing new. Returns it as stored.
   */
  follow(record: SubscriptionRecord): Promise<SubscriptionRecord>
  /** Changes a follow's mode, scope or formats. */
  update(
    id: string,
    patch: Partial<Pick<SubscriptionRecord, 'mode' | 'scope' | 'bookFormats' | 'nextCheckAt'>>,
  ): Promise<SubscriptionRecord | null>
  /** Ends the follow; returns it as it was, or null when there was none. */
  remove(userId: string, subjectKey: string): Promise<SubscriptionRecord | null>
  markSeen(userId: string, subjectKey: string): Promise<boolean>
  /** Live follows whose next check is due, longest waiting first. */
  listDue(now: number, limit: number): Promise<DueSubscriptionRecord[]>
  /** Records a check of one follow: the works it now knows, how many are new to the member, and when it is read next. */
  recordCheck(
    id: string,
    check: { known: readonly string[] | null; added: number; checkedAt: number | null; nextCheckAt: number },
  ): Promise<void>
}

export type DoubanBookList = 'top250' | 'latest'

export interface ImportedLibraryEntry {
  sourceId: string
  status: 'wish' | 'collect'
  title: string
  aliases: string[]
  year: string | null
  markedAt: string | null
}

export interface LibraryEntryImporter {
  fetchEntries(profileId: string): Promise<ImportedLibraryEntry[]>
}

export interface ImportedMusicPlaylist {
  externalId: string
  title: string
  description: string | null
  coverUrl: string | null
  ownerName: string | null
  trackCount: number
  remoteUpdatedAt: string | null
}

export interface ImportedMusicTrack extends MusicTrackInput {}

export interface ImportedMusicRelease {
  externalId: string
  title: string
  artists: string[]
  releaseDate: string | null
  releaseType: MusicReleaseKind
  providerReleaseType: string | null
  coverUrl: string | null
}

export interface ConnectedMusicAccount {
  externalAccountId: string
  displayName: string
  avatarUrl: string | null
}

export interface ConnectorAuthStartInput {
  method: string
  input: Record<string, string>
}

export interface ConnectorAuthContinueInput {
  action: string
  input: Record<string, string>
}

export type ConnectorAuthTransition =
  | {
      status: 'pending'
      state: unknown
      challenge: ConnectorAuthChallenge
    }
  | {
      status: 'connected'
      credentials: unknown
      account: ConnectedMusicAccount
    }
  | {
      status: 'expired'
    }

/** Signs an account in to a music platform, as a state machine of opaque states and public challenges. */
export interface MusicPlatformAuth {
  modes: readonly ConnectorAuthMode[]
  start(input: ConnectorAuthStartInput): Promise<ConnectorAuthTransition>
  continue(state: unknown, input: ConnectorAuthContinueInput): Promise<ConnectorAuthTransition>
}

/** What a music platform can do: read public profiles and their playlists, and download songs with an account. */
export type MusicPlatformCapability = 'profiles' | 'download'

/** A public profile on a music platform. */
export type MusicPlatformProfile = ConnectedMusicAccount

export interface MusicPlatformSession {
  /** Profiles a profile link, an id or a nickname names, best match first. Works without an account. */
  findProfile(input: string): Promise<MusicPlatformProfile[]>
  /** A profile's public playlists. Works without an account. */
  listPlaylists(profileId: string): Promise<ImportedMusicPlaylist[]>
  listTracks(playlistId: string): Promise<ImportedMusicTrack[]>
  getReleases(releaseIds: string[]): Promise<ImportedMusicRelease[]>
  /** Songs the service finds for a search such as "title artist", in its order of relevance. */
  searchSongs(query: string): Promise<ImportedMusicTrack[]>
  /** The signed-in account, or null when its sign-in no longer works. Needs an account. */
  account(): Promise<MusicPlatformProfile | null>
  /** Needs an account. */
  checkTrackAvailability(trackIds: string[]): Promise<MusicTrackAvailabilityCheckResult>
  /** Needs an account. */
  resolve(input: { trackId: string; quality: MusicDownloadQuality }): Promise<ResolvedMusicResource>
}

export interface MusicPlatform {
  /** Also the connector kind stored for it, such as `netease`. */
  id: string
  capabilities: readonly MusicPlatformCapability[]
  accountAuth?: MusicPlatformAuth
  /** Opens a session with an account's credentials, or anonymously with null. */
  open(account: unknown | null): MusicPlatformSession
}

export interface MusicTrackAvailabilityCheckResult {
  results: Map<string, MusicTrackAvailabilityResult>
  interrupted: MusicAvailabilityInterruption | null
}

export interface MusicTrackAvailabilityResult {
  status: MusicDownloadStatus
  reason: MusicAvailabilityReason | null
  providerCode: string | null
  providerDetails: MusicAvailabilityProviderDetails
}

export interface MusicAvailabilityInterruption {
  reason: Extract<
    MusicAvailabilityReason,
    'authentication_required' | 'risk_control' | 'rate_limited' | 'provider_error'
  >
  providerCode: string | null
  message: string
}

export interface ResolvedMusicResource {
  url: string
  headers: Record<string, string>
  quality: MusicDownloadQuality
  extension: string
  contentType: string | null
  contentLength: number | null
}

export interface DownloadSourceContentGateway {
  torrent(uri: string): Promise<Uint8Array<ArrayBuffer>>
}

export class MusicResourceUnavailableError extends Error {
  constructor(
    message: string,
    public readonly availability: MusicTrackAvailabilityResult = {
      status: 'unavailable',
      reason: 'provider_unavailable',
      providerCode: null,
      providerDetails: {},
    },
  ) {
    super(message)
    this.name = 'MusicResourceUnavailableError'
  }
}

export interface StorageOptions {
  forcePathStyle: boolean
}

export interface StorageConfig {
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  credentials: StorageCredentialsInput
  options: StorageOptions
  /** The OAuth session of a storage whose refresh token rotates on every use (ZPan). */
  session?: StorageSession
}

/** Hands out a storage's current access token, refreshing it, and saving the rotated refresh token, as needed. */
export interface StorageSession {
  accessToken(): Promise<string>
  /** Forgets the cached access token, such as after the storage refused it. */
  invalidate(): void
}

/** The OAuth client Airkino registered with one ZPan. */
export interface ZpanOAuthClient {
  clientId: string
  clientSecret: string
}

export interface ZpanTokens {
  accessToken: string
  refreshToken: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** ZPan as an OAuth 2.0 authorization server: a standard confidential client with PKCE (saltbo/zpan#891). */
export interface ZpanOAuth {
  /** Registers Airkino as a client of the ZPan at `endpoint` (RFC 7591). */
  register(endpoint: string, redirectUri: string): Promise<ZpanOAuthClient>
  /** Where to send the user to approve the client for one ZPan workspace. */
  authorizationUrl(
    endpoint: string,
    input: { client: ZpanOAuthClient; redirectUri: string; state: string; codeChallenge: string },
  ): Promise<string>
  redeemCode(
    endpoint: string,
    input: { client: ZpanOAuthClient; code: string; redirectUri: string; codeVerifier: string },
  ): Promise<ZpanTokens>
  /** Throws ZpanGrantError when ZPan no longer honours the refresh token. */
  refresh(endpoint: string, input: { client: ZpanOAuthClient; refreshToken: string }): Promise<ZpanTokens>
}

/** ZPan could not be reached, or answered in a way Airkino cannot use; the message says which. */
export class ZpanOAuthError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanOAuthError'
  }
}

/** ZPan refused the grant: the user revoked it, or it expired; the storage has to be authorized again. */
export class ZpanGrantError extends ZpanOAuthError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanGrantError'
  }
}

export interface StorageRecord {
  id: string
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  credentialsEncrypted: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
  healthStatus: HealthStatus
  healthMessage: string | null
  healthCheckedAt: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface StorageHealthPatch {
  status: 'online' | 'offline'
  message: string
  checkedAt: number
}

export interface CreateStorageRecordInput {
  id: string
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  credentialsEncrypted: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
  createdAt: number
  updatedAt: number
}

export interface UpdateStorageRecordInput {
  name: string
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  /** Absent keeps the stored credentials, so an edit never undoes a refresh token rotated meanwhile. */
  credentialsEncrypted?: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
}

/** Storages are instance-wide; at most one live storage is the default. */
export interface StoragesRepo extends FailureStreaks {
  list(input: { page: number; pageSize: number }): Promise<{ items: StorageRecord[]; total: number }>
  listEnabled(): Promise<StorageRecord[]>
  get(id: string): Promise<StorageRecord | null>
  getEnabled(id: string): Promise<StorageRecord | null>
  getDefault(): Promise<StorageRecord | null>
  create(record: CreateStorageRecordInput): Promise<StorageRecord>
  update(id: string, expectedUpdatedAt: number, input: UpdateStorageRecordInput): Promise<StorageRecord | null>
  softDelete(id: string, expectedUpdatedAt?: number): Promise<boolean>
  setHealth(id: string, health: StorageHealthPatch): Promise<StorageRecord | null>
  /** Replaces the encrypted credentials without counting as an edit, such as after a token refresh. */
  saveCredentials(id: string, credentialsEncrypted: string): Promise<void>
}

export interface CreateMultipartUploadInput {
  objectKey: string
  fileName: string
  totalBytes: number
  partSizeBytes: number
  contentType?: string | null
}

export interface CreateMultipartUploadResult {
  providerUploadId: string
  partSizeBytes?: number
  partCount?: number
  initialParts?: DownloadUploadPartGrant[]
  instant?: boolean
  resultEtag?: string | null
  expiresAt?: number
}

export interface PresignUploadPartInput {
  objectKey: string
  providerUploadId: string
  partNumber: number
  partSizeBytes: number
  totalBytes: number
  expiresInSeconds: number
}

export interface StorageGateway {
  /**
   * `content_range` for a storage whose upload is one resumable URL that takes the bytes in
   * order (Google Drive, OneDrive); its parts must not be sent in parallel. Multipart otherwise.
   */
  readonly uploadMode?: 'content_range'
  probe(config: StorageConfig): Promise<void>
  createMultipartUpload(config: StorageConfig, input: CreateMultipartUploadInput): Promise<CreateMultipartUploadResult>
  presignUploadPart(config: StorageConfig, input: PresignUploadPartInput): Promise<DownloadUploadPartGrant>
  presignUploadParts?(
    config: StorageConfig,
    input: Omit<PresignUploadPartInput, 'partNumber'> & { partNumbers: number[] },
  ): Promise<DownloadUploadPartGrant[]>
  completeMultipartUpload(
    config: StorageConfig,
    input: { objectKey: string; providerUploadId: string; parts: Array<{ partNumber: number; etag: string }> },
  ): Promise<{ etag: string | null }>
  abortMultipartUpload(config: StorageConfig, input: { objectKey: string; providerUploadId: string }): Promise<void>
  /**
   * A short-lived URL that reads the stored object without Airkino credentials.
   * Absent for a storage that cannot hand out one.
   */
  createDownloadLink?(config: StorageConfig, input: { objectKey: string; expiresInSeconds: number }): Promise<string>
  /**
   * The authorized request the Worker makes to read the stored object on a player's behalf.
   * Only for a storage that cannot hand out links (Google Drive): its credentials never leave
   * the Worker.
   */
  createDownloadRequest?(config: StorageConfig, input: { objectKey: string }): Promise<StoredFileRequest>
  /**
   * Lists the files under a folder and its subfolders, one page at a time. Paths and keys are
   * from the storage root: the bucket, the drive, or the configured Google Drive folder.
   */
  listFiles(config: StorageConfig, input: { path: string; cursor: string | null }): Promise<StoredFilePage>
  /**
   * The key of the file an upload to `objectKey` wrote, or null when it is no longer there.
   * ZPan and Google Drive write an upload as its file name in the storage folder, so for them
   * the key differs from the upload's objectKey.
   */
  locateUpload(config: StorageConfig, objectKey: string): Promise<string | null>
  /** The drive's quota in bytes. Absent for a storage that has none to report (S3). */
  readQuota?(config: StorageConfig): Promise<{ totalBytes: number; usedBytes: number } | null>
}

/** A file in a storage, as a listing reports it. */
export interface StoredFile {
  /** Path from the storage root, `/`-separated; the objectKey createDownloadLink takes. */
  key: string
  name: string
  sizeBytes: number
  /** What the storage reports about a video, when it reports anything (Google Drive, OneDrive). */
  media?: StorageScanFileMedia
}

/** An authorized request for a stored file's bytes. */
export interface StoredFileRequest {
  url: string
  headers: Record<string, string>
}

/**
 * How a player reads a stored file: redirected to a short-lived link from the storage, or, for a
 * storage that has no links (Google Drive), through the Worker with an authorized request.
 */
export type StoredFileAccess = { kind: 'redirect'; location: string } | { kind: 'proxy'; request: StoredFileRequest }

/**
 * Remembers how a stored file opens for a while, so a player's next range requests of the same
 * file (a player asks for the start, the end and the keyframes before the first frame) skip the
 * storage's API. A miss, or a cache that fails, only costs the storage round trips again.
 */
export interface StoredFileAccessCache {
  get(key: string): Promise<StoredFileAccess | null>
  put(key: string, access: StoredFileAccess, ttlSeconds: number): Promise<void>
}

/** Reads a stored file through the Worker, forwarding a player's range request. */
export interface StoredFileProxy {
  fetch(request: StoredFileRequest, input: { method: 'GET' | 'HEAD'; range?: string }): Promise<Response>
}

export interface StoredFilePage {
  files: StoredFile[]
  /** Where the next page starts; null after the last page. */
  cursor: string | null
}

export interface DownloadUploadPartRecord {
  partNumber: number
  etag: string
}

export interface DownloadUploadRecord {
  id: string
  downloadId: string
  storageId: string
  idempotencyKey: string | null
  requestHash: string | null
  objectKey: string
  fileName: string
  contentType: string | null
  /** The file's position in its torrent's info dictionary, when it comes from a torrent. */
  fileIdx: number | null
  /** How many files the download archives, as the agent declared; null means one. */
  fileCount: number | null
  totalBytes: number
  partSizeBytes: number
  partCount: number
  providerUploadId: string
  status: DownloadUploadStatus
  completedParts: DownloadUploadPartRecord[]
  resultEtag: string | null
  expiresAt: number
  completedAt: number | null
  canceledAt: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface DownloadUploadsRepo {
  create(record: DownloadUploadRecord): Promise<boolean>
  get(downloadId: string, uploadId: string): Promise<DownloadUploadRecord | null>
  findByIdempotency(downloadId: string, idempotencyKey: string): Promise<DownloadUploadRecord | null>
  listByDownload(downloadId: string): Promise<DownloadUploadRecord[]>
  complete(
    downloadId: string,
    uploadId: string,
    expectedUpdatedAt: number,
    input: { parts: DownloadUploadPartRecord[]; resultEtag: string | null; completedAt: number },
  ): Promise<DownloadUploadRecord | null>
  cancel(
    downloadId: string,
    uploadId: string,
    expectedUpdatedAt: number,
    canceledAt: number,
  ): Promise<DownloadUploadRecord | null>
}

export interface AgentTaskAssignment {
  type: 'task.assign'
  downloadId: string
  storageId: string
  uploadToken: string
  /** Where the agent reports the files it downloaded; the reply holds an upload session per file to archive. */
  manifestUrl: string
  /** The download's upload sessions, which the agent drives by id under this URL. */
  uploadBaseUrl: string
  resource: {
    sourceType: CreateDownloadInput['sourceType']
    uri: string
    title?: string
  }
  /** A task started to be streamed: the agent fetches this file's beginning first. */
  stream?: { fileIdx: number }
  issuedAt: number
}

export interface DownloaderHubStatus {
  online: boolean
  connectionCount: number
  connectedAt: string | null
  lastSeenAt: string | null
  agentVersion: string | null
}

/** Who a live event goes to: every signed-in member, or administrators only. */
export type LiveAudience = 'members' | 'admins'

/** Pushes events to the browsers connected to `GET /api/live`. */
export interface LiveEventsGateway {
  /** Sends the event to the audience's open connections; returns how many there were. */
  publish(event: LiveEvent, audience: LiveAudience): Promise<{ listeners: number }>
}

export interface DownloaderHubGateway {
  getStatus(downloaderId: string): Promise<DownloaderHubStatus>
  assignTask(downloaderId: string, assignment: AgentTaskAssignment): Promise<{ delivered: boolean; queued: boolean }>
  cancelTask(downloaderId: string, downloadId: string, reason?: string): Promise<{ delivered: boolean }>
  abortTask(downloaderId: string, downloadId: string, reason?: string): Promise<{ delivered: boolean }>
  /** Has the download's node stop it and keep its data; the node confirms with task.paused. */
  pauseTask(downloaderId: string, downloadId: string): Promise<{ delivered: boolean }>
  /** The piece layout the agent reported for a torrent it downloads; null before its metadata arrived. */
  getStreamLayout(downloaderId: string, downloadId: string): Promise<StreamLayout | null>
  /**
   * Has the agent fetch and upload the pieces from `offset` of the file on, and
   * waits until `piece` is in the stream buffer, at most `timeoutMs`.
   */
  waitForPiece(downloaderId: string, input: StreamPieceWait): Promise<StreamPieceWaitResult>
  /** Records that a piece reached the stream buffer and wakes the requests waiting for it. */
  pieceStored(downloaderId: string, downloadId: string, piece: number): Promise<void>
  /** Forgets a download's stream state and fails the requests still waiting for it. */
  releaseStream(downloaderId: string, downloadId: string): Promise<void>
  /** Closes the downloader's open sessions, or only those opened with the given node key. */
  closeSessions(downloaderId: string, keyThumbprint?: string): Promise<void>
}

export interface StreamPieceWait {
  downloadId: string
  readerId?: string
  fileIdx: number
  offset: number
  piece: number
  timeoutMs: number
}

/** stored: the piece arrived; timeout: it did not in time; offline: no agent is connected; released: the stream ended. */
export type StreamPieceWaitResult = 'stored' | 'timeout' | 'offline' | 'released'

/** Temporary storage for the verified pieces of torrents being streamed while they download. */
export interface StreamBuffer {
  putPiece(downloadId: string, piece: number, body: ReadableStream<Uint8Array>, length: number): Promise<void>
  /** `length` bytes from `offset` of the piece, or null when the piece is not stored. */
  readPiece(
    downloadId: string,
    piece: number,
    slice: { offset: number; length: number },
  ): Promise<ReadableStream<Uint8Array> | null>
  hasPiece(downloadId: string, piece: number): Promise<boolean>
  /** Deletes every piece stored for the download. */
  deleteDownload(downloadId: string): Promise<void>
}

export interface MediaFileRecord {
  id: string
  tmdbId: number
  imdbId: string | null
  mediaType: MediaFileMediaType
  seasonNumber: number | null
  episodeNumber: number | null
  storageId: string
  objectKey: string
  fileName: string
  sizeBytes: number
  quality: MediaFileQuality
  infoHash: string | null
  fileIdx: number | null
  downloadId: string | null
  createdAt: number
  updatedAt: number
}

/** Narrows the media index. A series lookup names the season and episode as well. */
export interface MediaFileQuery {
  tmdbId?: number
  /** Required with tmdbId, since films and series have separate TMDB ids. */
  mediaType?: MediaFileMediaType
  imdbId?: string
  seasonNumber?: number
  episodeNumber?: number
}

/** An album the music index holds, named by MusicBrainz (instance-wide). */
export interface MusicLibraryAlbumRecord {
  requestedKey?: string | null
  coverRetryAt?: number
  id: string
  albumKey: string
  title: string
  artist: string | null
  artistKey: string | null
  releaseYear: string | null
  coverUrl: string | null
  genres: string[]
  /** The MusicBrainz track list the album's files are placed on. */
  tracks: AlbumTrack[]
  createdAt: number
  updatedAt: number
}

/** An audio file archived to a storage, placed on its album. */
export interface MusicLibraryFileRecord {
  id: string
  albumId: string
  discNumber: number
  trackNumber: number | null
  title: string
  recordingKey: string | null
  durationMs: number | null
  format: string
  bitDepth: number | null
  sampleRateHz: number | null
  storageId: string
  objectKey: string
  fileName: string
  sizeBytes: number
  downloadId: string | null
  createdAt: number
}

/** A file of the music index with the album it belongs to. */
export interface MusicLibraryTrackRow extends MusicLibraryFileRecord {
  album: MusicLibraryAlbumRecord
}

export interface MusicLibraryRepo {
  listSavedAlbumsDueForCover?(now: number, limit: number): Promise<Pick<MusicLibraryAlbumRecord, 'id' | 'albumKey'>[]>
  updateSavedAlbumCover?(id: string, coverUrl: string | null | undefined, retryAt: number): Promise<void>
  listAlbumsDueForCover?(now: number, limit: number): Promise<Pick<MusicLibraryAlbumRecord, 'id' | 'albumKey'>[]>
  updateAlbumCover?(id: string, coverUrl: string | null | undefined, retryAt: number): Promise<void>
  /** Writes an album's MusicBrainz details, keeping its id when it is already indexed. */
  upsertAlbum(
    album: Omit<MusicLibraryAlbumRecord, 'id' | 'createdAt' | 'updatedAt'>,
    now: number,
  ): Promise<MusicLibraryAlbumRecord>
  /** Returns false when the stored file is already indexed. */
  createFile(record: MusicLibraryFileRecord): Promise<boolean>
  findAlbum(albumKey: string): Promise<MusicLibraryAlbumRecord | null>
  getFile(id: string): Promise<MusicLibraryTrackRow | null>
  /** Every indexed track on an enabled storage, optionally of one album, in album and track order. */
  listTracks(albumKey?: string, recordingKey?: string): Promise<MusicLibraryTrackRow[]>
  /** Completed uploads of album downloads with no music index entry yet, oldest first. */
  listUnindexedArchivedFiles(limit: number): Promise<ArchivedFile[]>
}

/** A book the drive holds, named by Open Library. */
export interface BookLibraryBookRecord {
  id: string
  bookKey: string
  title: string
  authors: string[]
  firstPublishYear: number | null
  coverUrl: string | null
  subjects: string[]
  createdAt: number
  updatedAt: number
}

/** An ebook file or an audiobook part archived to a storage, filed under its book. */
export interface BookLibraryFileRecord {
  id: string
  bookId: string
  format: BookFormat
  fileFormat: string
  partNumber: number | null
  title: string
  storageId: string
  objectKey: string
  fileName: string
  sizeBytes: number
  downloadId: string | null
  createdAt: number
}

/** A file of the book index with the book it belongs to. */
export interface BookLibraryFileRow extends BookLibraryFileRecord {
  book: BookLibraryBookRecord
}

export interface BookProgressRecord {
  userId: string
  bookKey: string
  format: BookFormat
  fileId: string
  location: string
  fraction: number
  chapter: string | null
  updatedAt: number
}

export interface BookLibraryRepo {
  /** Writes a book's Open Library details, keeping its id when it is already indexed. */
  upsertBook(
    book: Omit<BookLibraryBookRecord, 'id' | 'createdAt' | 'updatedAt'>,
    now: number,
  ): Promise<BookLibraryBookRecord>
  findBook(bookKey: string): Promise<BookLibraryBookRecord | null>
  /** Returns false when the stored file is already indexed. */
  createFile(record: BookLibraryFileRecord): Promise<boolean>
  getFile(id: string): Promise<BookLibraryFileRow | null>
  /** Every indexed file on an enabled storage, optionally of one book, newest book first. */
  listFiles(bookKey?: string): Promise<BookLibraryFileRow[]>
  /** Completed uploads of book downloads with no book index entry yet, oldest first. */
  listUnindexedArchivedFiles(limit: number): Promise<ArchivedFile[]>
  listProgress(userId: string, bookKey?: string): Promise<BookProgressRecord[]>
  putProgress(record: BookProgressRecord): Promise<void>
}

export interface BookAnnotationRecord {
  id: string
  userId: string
  fileId: string
  location: string
  quote: string
  color: BookAnnotationColor
  note: string | null
  chapter: string | null
  createdAt: number
  updatedAt: number
}

/** Passages members marked in ebook files; a delete leaves a tombstone the reads skip. */
export interface BookAnnotationsRepo {
  /** The member's live annotations in one file, oldest first. */
  list(userId: string, fileId: string): Promise<BookAnnotationRecord[]>
  get(userId: string, id: string): Promise<BookAnnotationRecord | null>
  create(record: BookAnnotationRecord): Promise<void>
  update(record: BookAnnotationRecord): Promise<void>
  /** Returns false when the member has no live annotation by that id. */
  delete(userId: string, id: string, now: number): Promise<boolean>
}

export interface MediaFilesRepo {
  /** Returns false when the stored file is already indexed. */
  create(record: MediaFileRecord): Promise<boolean>
  list(query: MediaFileQuery & { page: number; pageSize: number }): Promise<{ items: MediaFileRecord[]; total: number }>
  get(id: string): Promise<MediaFileRecord | null>
  /** Every indexed file of these titles, optionally of one season. */
  listByTitles(
    mediaType: MediaFileMediaType,
    tmdbIds: readonly number[],
    seasonNumber?: number,
  ): Promise<MediaFileRecord[]>
  /** How many distinct episodes each season of these series holds in the index. */
  countSeriesEpisodes(
    tmdbIds: readonly number[],
  ): Promise<Array<{ tmdbId: number; seasonNumber: number; episodeCount: number }>>
  /** Completed uploads of TMDB film and series downloads that have no index entry yet, oldest first. */
  listUnindexedArchivedFiles(limit: number): Promise<ArchivedFile[]>
  /** Every film and series with files on an enabled storage, with the built-in catalog's details when it has them. */
  listTitles(): Promise<IndexedTitle[]>
}

/** A film or series the index holds, as the built-in catalog describes it. */
export interface IndexedTitle {
  mediaType: MediaFileMediaType
  tmdbId: number
  /** When its newest file was indexed (epoch ms). */
  addedAt: number
  /** Null until the built-in catalog has ingested the title. */
  catalog: {
    title: string
    originalTitle: string | null
    overview: string | null
    year: number | null
    rating: number | null
    genres: string[]
    /** A TMDB image path (`/abc.jpg`) or an absolute URL. */
    posterPath: string | null
    backdropPath: string | null
  } | null
}

/** A person as the built-in Jellyfin server sees them. */
/** A file to add to the Jellyfin libraries. */
export interface MediaServerFile {
  storageId: string
  /** The file's key in its storage (see StoredFile.key), which playback links it by. */
  key: string
  /**
   * The path the library records: the index's objectKey for an archived file, the key for a
   * scanned one. A scan identifies the file by its folder and file names.
   */
  path: string
  name: string
  sizeBytes: number
}

export type MediaServerTitle =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }

/** The built-in Jellyfin server's libraries. */
export interface MediaServerCatalog {
  /** Adds a file whose title is known, with its metadata from TMDB. */
  addKnownFile(source: SourceTarget, title: MediaServerTitle, file: MediaServerFile): Promise<void>
  /**
   * Identifies a file by its path, searching TMDB, and adds it. `identified` is false for a
   * video added under its file name because TMDB had no title for it.
   */
  addScannedFile(
    source: SourceTarget,
    collectionType: StorageScanCollectionType,
    file: MediaServerFile,
  ): Promise<{ outcome: 'added' | 'updated' | 'ignored'; identified: boolean }>
  /** What a file's path says it is; null for a file that is not a video (subtitles, artwork, extras). */
  readScannedFile(collectionType: StorageScanCollectionType, path: string): StorageScanFileGuess | null
  /** Takes a file added under its file name out of the libraries, before it is added again as a known title. */
  removeUnidentifiedFile(storageId: string, key: string): Promise<void>
  /** Bytes each kind of content takes per storage, and how many titles the libraries hold. */
  usage(): Promise<{
    storages: Array<{ storageId: string; movie: number; series: number; unidentified: number }>
    library: { movies: number; series: number; episodes: number }
  }>
  /** Indexed archived files the libraries do not hold yet, oldest first. */
  listUncataloguedFiles(limit: number): Promise<MediaFileRecord[]>
  /**
   * Catalogued files whose title metadata was last written before `before`, or, for a series
   * recorded as airing, before `airingBefore`; oldest first.
   */
  listStaleCataloguedFiles(stale: { before: string; airingBefore: string }, limit: number): Promise<MediaFileRecord[]>
  /** Records whether a library series still airs, as TMDB said at `checkedAt`. */
  recordSeriesAiring(tmdbId: number, airing: boolean, checkedAt: string): Promise<void>
  /**
   * Rebuilds the system's collections from the libraries: TMDB film series and the smart
   * collections, unless an administrator turned them off. `onlyWhenChanged` skips the work when
   * no title changed since the last rebuild. The source is null when TMDB is not configured.
   */
  reconcileCollections(source: SourceTarget | null, options: { onlyWhenChanged: boolean }): Promise<boolean>
}

/** A film, series or episode of the built-in catalog, as a collection or playlist lists it. */
export interface CatalogEntry {
  itemId: string
  type: string
  /** The film's or series' TMDB id; an episode carries its series'. */
  tmdbId: number | null
  /** The film's or series' title. */
  title: string
  episodeTitle: string | null
  seasonNumber: number | null
  episodeNumber: number | null
  year: number | null
  overview: string | null
  rating: number | null
  /** TMDB image paths or absolute URLs; an episode has its series' poster. */
  posterPath: string | null
  backdropPath: string | null
  runtimeTicks: number | null
}

export interface CollectionRecord {
  id: string
  name: string
  overview: string | null
  source: string
  tmdbCollectionId: number | null
  posterPath: string | null
  backdropPath: string | null
}

/** The collections (Jellyfin BoxSets) the built-in server keeps. */
export interface CollectionsRepo {
  /** Every collection, with how many titles it holds and its first four, by name. */
  list(): Promise<Array<CollectionRecord & { itemCount: number; firstEntries: CatalogEntry[] }>>
  get(id: string): Promise<(CollectionRecord & { entries: CatalogEntry[] }) | null>
  findByTmdbCollection(tmdbCollectionId: number): Promise<CollectionRecord | null>
}

export interface PlaylistRecord {
  id: string
  name: string
  ownerUserId: string | null
  createdAt: string
  updatedAt: string
}

export interface PlaylistEntryRecord {
  entryId: string
  item: CatalogEntry
}

/** Personal playlists of the built-in Jellyfin server, which every Jellyfin client shares. */
export interface PlaylistsRepo {
  /** The playlists a person sees: their own and those without an owner, with every entry in order. */
  listVisible(userId: string): Promise<Array<PlaylistRecord & { entries: PlaylistEntryRecord[] }>>
  get(id: string): Promise<(PlaylistRecord & { entries: PlaylistEntryRecord[] }) | null>
  create(input: { ownerUserId: string; name: string; itemIds: string[] }): Promise<PlaylistRecord>
  delete(id: string): Promise<void>
  /** Appends items at the end, in the order given. */
  append(id: string, itemIds: string[]): Promise<void>
  removeEntry(id: string, entryId: string): Promise<boolean>
  /** Stores the entries' order; entries not named keep their place after those named. */
  reorder(id: string, entryIds: string[]): Promise<void>
  /** The catalog items a title adds: the film, a series' episodes in order, or one episode. */
  findTitleItems(title: PlaylistTitle): Promise<string[]>
}

export interface StorageScanRecord {
  id: string
  storageId: string
  requestedByUserId: string | null
  path: string
  collectionType: StorageScanCollectionType
  status: StorageScanStatus
  cursor: string | null
  addedCount: number
  updatedCount: number
  failedCount: number
  unidentifiedCount: number
  lastError: string | null
  finishedAt: number | null
  createdAt: number
  updatedAt: number
}

export type StorageScanPatch = Pick<
  StorageScanRecord,
  | 'status'
  | 'cursor'
  | 'addedCount'
  | 'updatedCount'
  | 'failedCount'
  | 'unidentifiedCount'
  | 'lastError'
  | 'finishedAt'
  | 'updatedAt'
>

export interface StorageScansRepo {
  create(record: StorageScanRecord): Promise<void>
  get(id: string): Promise<StorageScanRecord | null>
  list(input: { page: number; pageSize: number }): Promise<{ items: StorageScanRecord[]; total: number }>
  /** Writes the patch when the scan is unchanged since `expectedUpdatedAt`; null when it changed. */
  update(id: string, expectedUpdatedAt: number, patch: StorageScanPatch): Promise<StorageScanRecord | null>
  /** Queued or running scans last changed before `before`, oldest first. */
  listStalled(before: number, limit: number): Promise<StorageScanRecord[]>
}

export interface StorageScanFileRecord {
  id: string
  scanId: string
  storageId: string
  objectKey: string
  path: string
  name: string
  sizeBytes: number
  collectionType: StorageScanCollectionType
  status: StorageScanFileStatus
  reason: 'no_match' | 'failed'
  error: string | null
  guess: StorageScanFileGuess
  /** A TMDB search for the guessed title found a likely match when the scan recorded the file. */
  guessed: boolean
  media: StorageScanFileMedia | null
  match: StorageScanFileMatch | null
  createdAt: number
  updatedAt: number
}

export interface StorageScanFilesRepo {
  /**
   * Records an unidentified file a scan found. A file already recorded keeps its id; an
   * unidentified one takes the new scan's details, a skipped or matched one is left alone.
   * Returns false when the file was skipped or matched before, so it is not counted again.
   */
  record(record: StorageScanFileRecord): Promise<boolean>
  get(id: string): Promise<StorageScanFileRecord | null>
  /** Files of one status on enabled storages, optionally of one storage, oldest found first. */
  list(input: { status: StorageScanFileStatus; storageId?: string; limit: number }): Promise<StorageScanFileRecord[]>
  /** Moves an unidentified file to matched or skipped; false when it is no longer unidentified. */
  resolve(
    id: string,
    patch: { status: 'matched' | 'skipped'; match: StorageScanFileMatch | null; updatedAt: number },
  ): Promise<boolean>
}

export interface StorageScanQueue {
  enqueue(input: { scanId: string }): Promise<void>
}

// ─── Play state (the built-in Jellyfin server's, shared with every Jellyfin client) ───

/** A film, or one episode of a series, by its TMDB ids. */
export type PlayTitle =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }

/** A catalogue item of the media server. */
export interface PlayCatalogItem {
  id: string
  /** The length the catalogue knows, in ticks. */
  runtimeTicks: number | null
}

export interface PlayStateRecord {
  itemId: string
  positionTicks: number
  isPlayed: boolean
  playCount: number
  lastPlayedAt: string | null
  updatedAt: string
}

/** A catalogued episode of a series, by its numbers. */
export interface PlayCatalogEpisode extends PlayCatalogItem {
  seasonNumber: number
  episodeNumber: number
}

/** A catalogued film's or series' played marks, for one person. */
export interface TitlePlayMarks {
  kind: 'movie' | 'tv'
  tmdbId: number
  /** The film's or series' own row; null when none was written. */
  mark: { played: boolean; updatedAt: string } | null
  /** Each episode's row the person has, for a series. */
  episodes: Array<{ played: boolean; updatedAt: string }>
  /** How many episodes the catalogue holds, for a series. */
  episodeCount: number
}

/** A film or episode a person stopped in, with what the catalogue says about it. */
export interface InProgressRecord {
  kind: 'movie' | 'episode'
  /** The film's TMDB id, or the series' for an episode. */
  tmdbId: number
  seasonNumber: number | null
  episodeNumber: number | null
  /** The film's or the series' title. */
  title: string
  episodeTitle: string | null
  /** TMDB image paths (`/abc.jpg`) or absolute URLs. */
  backdropPath: string | null
  /** The film's or the series' portrait poster. */
  posterPath: string | null
  stillPath: string | null
  positionTicks: number
  isPlayed: boolean
  runtimeTicks: number | null
  lastPlayedAt: string
}

export interface PlayStateRepo {
  /** The catalogue item of a film or episode; null when the media server does not hold it. */
  findItem(title: PlayTitle): Promise<PlayCatalogItem | null>
  /** The items a watched mark of a film or series covers: the film, or the series and its episodes. */
  listTitleItemIds(kind: 'movie' | 'tv', tmdbId: number): Promise<string[]>
  /** The catalogued episodes of a series that have a season and an episode number. */
  listSeriesEpisodes(tmdbId: number): Promise<PlayCatalogEpisode[]>
  listStates(userId: string, itemIds: readonly string[]): Promise<PlayStateRecord[]>
  saveStates(userId: string, states: readonly PlayStateRecord[]): Promise<void>
  /** Every catalogued film and series the person has a play state for. */
  listTitleMarks(userId: string): Promise<TitlePlayMarks[]>
  /**
   * Films and episodes with a saved place that are not marked played, most recently played
   * first; at most `limit` of them.
   */
  listInProgress(userId: string, limit: number): Promise<InProgressRecord[]>
}

export interface MediaSegment {
  type: 'intro' | 'credits' | 'recap' | 'other'
  startTicks: number
  endTicks: number
}

/** Opening and credits markers of a catalogue item, from the media server's plugins. */
export interface MediaSegmentsGateway {
  forItem(itemId: string): Promise<MediaSegment[]>
}

/** A subtitle file the media server found next to a video. */
export interface SubtitleRecord {
  id: string
  storageId: string
  /** Its key in the storage. */
  remoteId: string
  fileName: string
  language: string
  displayTitle: string
  codec: string
  isDefault: boolean
  isForced: boolean
}

export interface SubtitlesRepo {
  /** Subtitles stored next to a video, by the video's place in its storage. */
  listForVideo(storageId: string, objectKey: string): Promise<SubtitleRecord[]>
  get(id: string): Promise<SubtitleRecord | null>
}

export type FetchedSubtitleOrigin = SubtitleSourceId | 'machine'

export interface FetchedSubtitleRecord {
  id: string
  mediaFileId: string
  language: SubtitleLanguage
  bilingual: boolean
  origin: FetchedSubtitleOrigin
  sourceRef: string | null
  releaseName: string | null
  format: 'srt' | 'vtt' | 'ass' | 'ssa'
  content: string
  syncScale: number | null
  syncOffsetMs: number | null
  createdAt: number
}

export interface SubtitleSearchState {
  mediaFileId: string
  status: 'found' | 'missing'
  foundIn: 'fetched' | 'stored' | 'embedded' | null
  attempts: number
  firstSearchedAt: number
  lastSearchedAt: number
  nextSearchAt: number | null
}

/** An indexed video the subtitle search works on, with what the built-in catalog knows of it. */
export interface SubtitleSearchTarget {
  file: MediaFileRecord
  title: string | null
  originalTitle: string | null
  year: number | null
  runtimeMs: number | null
  state: SubtitleSearchState | null
}

export interface SubtitleCoverageCounts {
  total: number
  withChinese: number
  external: number
  embedded: number
}

export interface FetchedSubtitlesRepo {
  /** A video's fetched subtitles, without their text. */
  listForFile(mediaFileId: string): Promise<Array<Omit<FetchedSubtitleRecord, 'content'>>>
  get(id: string): Promise<FetchedSubtitleRecord | null>
  add(record: FetchedSubtitleRecord): Promise<void>
  /** Removes fetched subtitles and their entries in the built-in catalog. */
  remove(ids: readonly string[]): Promise<void>
  /** How many subtitles each origin supplied since then. */
  countSince(since: number): Promise<Partial<Record<FetchedSubtitleOrigin, number>>>
  /**
   * Lists fetched subtitles in the built-in Jellyfin catalog (as jf_media_subtitles rows under
   * FETCHED_SUBTITLE_STORAGE_ID) once their video is catalogued; returns how many it linked.
   */
  linkToCatalogue(label: (record: Omit<FetchedSubtitleRecord, 'content'>) => string, limit: number): Promise<number>
  /** Live indexed videos never searched yet (newest first), then those whose next search is due. */
  listDue(now: number, limit: number): Promise<SubtitleSearchTarget[]>
  saveSearch(state: SubtitleSearchState): Promise<void>
  coverage(): Promise<SubtitleCoverageCounts>
  /** Live videos without a Chinese subtitle, newest first. */
  listMissing(input: { page: number; pageSize: number }): Promise<{
    items: Array<
      Omit<SubtitleMissingItem, 'nextSearchAt' | 'posterUrl'> & {
        posterPath: string | null
        nextSearchAt: number | null
        searched: boolean
      }
    >
    total: number
  }>
  /** Makes every video still without a Chinese subtitle due now, including those no longer looked for. */
  requeueMissing(now: number): Promise<number>
}

export interface SubtitleQuery {
  kind: 'movie' | 'episode'
  tmdbId: number
  imdbId: string | null
  title: string | null
  originalTitle: string | null
  year: number | null
  seasonNumber: number | null
  episodeNumber: number | null
  /** The library file's name, its release. */
  fileName: string
}

export interface SubtitleCandidate extends SubtitleCandidateInfo {
  source: SubtitleSourceId
  /** The site's id for the subtitle file. */
  ref: string
  /** For a season pack: the episode to take from it, as S01E02. */
  episodeTag: string | null
}

/** A subtitle site. Each method throws SubtitleQuotaError when the site's quota is used up. */
export interface SubtitleProvider {
  search(credentials: SubtitleSourceCredentials, query: SubtitleQuery): Promise<SubtitleCandidate[]>
  /** The subtitle file itself: its name (for the format) and bytes. */
  download(
    credentials: SubtitleSourceCredentials,
    candidate: SubtitleCandidate,
  ): Promise<{ fileName: string; bytes: Uint8Array }>
}

export class SubtitleQuotaError extends Error {
  constructor(
    message: string,
    public readonly resetAt: string | null,
  ) {
    super(message)
    this.name = 'SubtitleQuotaError'
  }
}

export interface SubtitleTranslationConfig {
  baseUrl: string
  apiKey: string
  model: string
}

/** An OpenAI-compatible chat API that translates subtitle lines. */
export interface SubtitleTranslator {
  /** The lines in the target language, one for each line given. */
  translate(
    config: SubtitleTranslationConfig,
    lines: readonly string[],
    target: 'zh-Hans' | 'zh-Hant',
  ): Promise<string[]>
}

/** Who an import item belongs to: a film connector (Douban, Trakt) or a followed list. */
export type ImportSource = { connectorId: string } | { listId: string }

export interface ImportItemWrite {
  mediaKey: string
  status: ImportedStatus
  requestState: ImportRequestState | null
}

export interface ImportItemsRepo {
  /** What the source already brought in, by media key. */
  list(source: ImportSource): Promise<Map<string, ImportedItemState>>
  /** Inserts or updates these titles of the source. */
  upsert(source: ImportSource, items: ImportItemWrite[], now: string): Promise<void>
  /** How many of the source's titles are wanted and how many watched. */
  count(source: ImportSource): Promise<{ saved: number; watched: number }>
  /** Forgets the source's titles that are no longer listed (the library keeps them). */
  removeMissing(source: ImportSource, keep: readonly string[]): Promise<void>
}

export interface ImportListRecord {
  id: string
  userId: string
  provider: ImportListProvider
  externalId: string
  url: string
  title: string
  frequency: ImportListFrequency
  policy: ImportPolicy
  itemCount: number
  inLibraryCount: number
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ImportListSyncResult | null
  createdAt: string
  updatedAt: string
}

export interface ImportListsRepo {
  list(userId: string): Promise<ImportListRecord[]>
  get(userId: string, id: string): Promise<ImportListRecord | null>
  /** False when the member already follows this list. */
  create(record: ImportListRecord): Promise<boolean>
  update(
    userId: string,
    id: string,
    input: { frequency?: ImportListFrequency; policy?: ImportPolicy },
    now: string,
  ): Promise<ImportListRecord | null>
  delete(userId: string, id: string): Promise<boolean>
  /** Every member's lists, for the scheduled sync to pick the due ones. */
  listAll(): Promise<ImportListRecord[]>
  markSynced(
    id: string,
    input:
      | { title: string; itemCount: number; inLibraryCount: number; result: ImportListSyncResult }
      | { error: string },
    now: string,
  ): Promise<void>
}

/** Earlier TMDB look-ups of Letterboxd films, by `ref` (`letterboxd:<slug>`). */
export interface ImportRefResolution {
  mediaKey: string | null
  resolvedAt: string
}

export interface ImportRefCache {
  /** Missing refs are omitted; a null media key records a completed lookup with no match. */
  get(refs: readonly string[]): Promise<Map<string, ImportRefResolution>>
  put(entries: Array<{ ref: string; mediaKey: string | null }>, now: string): Promise<Map<string, ImportRefResolution>>
}

/** One title of a fetched list, as the list's site identifies it. */
export type ImportListEntry = ({ type: 'tmdb' } & TmdbTitleRef) | { type: 'letterboxd'; slug: string }

/** Reads public lists from Letterboxd and MDBList (TMDB lists go through the media provider). */
export interface ImportListFetcher {
  fetch(
    provider: Exclude<ImportListProvider, 'tmdb'>,
    externalId: string,
  ): Promise<{ title: string; entries: ImportListEntry[] }>
  /** The TMDB title a Letterboxd film page links to, or null when it links none. */
  resolveLetterboxdFilm(slug: string): Promise<TmdbTitleRef | null>
}

export interface TraktTokens {
  accessToken: string
  refreshToken: string
  /** ISO time the access token stops working. */
  expiresAt: string
}

export interface TraktDeviceCode {
  deviceCode: string
  userCode: string
  verificationUrl: string
  expiresIn: number
  interval: number
}

export type TraktDevicePoll =
  | { status: 'authorized'; tokens: TraktTokens }
  | { status: 'pending' | 'slow_down' | 'denied' | 'expired' }

/** A title on Trakt, with when it was added or last watched. */
export interface TraktItem extends TmdbTitleRef {
  at: string | null
}

/** The member's Trakt account: what they want to watch, what they watched and their own lists. */
export interface TraktLibrary {
  watchlist: TraktItem[]
  /** Films watched, and series with every aired episode watched. */
  watched: TraktItem[]
  /** Series with some but not all aired episodes watched. */
  inProgress: TraktItem[]
  lists: Array<{ name: string; items: TraktItem[] }>
}

/** Trakt's API with this instance's Trakt app (set in Admin › Instance). */
export interface TraktGateway {
  startDeviceLogin(): Promise<TraktDeviceCode>
  pollDeviceLogin(deviceCode: string): Promise<TraktDevicePoll>
  refresh(refreshToken: string): Promise<TraktTokens>
  /** The account's username and display name. */
  account(accessToken: string): Promise<{ username: string; name: string; avatarUrl: string | null }>
  library(accessToken: string): Promise<TraktLibrary>
}

export interface BackgroundTasksRepo {
  list(): Promise<(BackgroundTaskRun & { taskId: string })[]>
  claim(taskId: string, run: BackgroundTaskRun, staleBefore: number, previousRunId?: string): Promise<boolean>
  start(taskId: string, runId: string, now: number, staleBefore: number): Promise<boolean>
  finish(
    taskId: string,
    runId: string,
    expected: 'queued' | 'running',
    finishedAt: number,
    outcome: { status: 'succeeded' | 'failed' | 'deferred'; failure: BackgroundTaskRun['failure'] },
  ): Promise<void>
}

export interface BackgroundTaskQueue {
  enqueue(taskId: string, runId: string): Promise<void>
}

export interface ReadingCardRecord {
  mediaKey: string
  card: ReadingCard | null
  retryAt: number
  updatedAt: number
}

export interface ReadingCardsRepo {
  list(keys: string[]): Promise<ReadingCardRecord[]>
  save(record: ReadingCardRecord, savedOnly?: boolean): Promise<void>
  deleteUnsaved(mediaKey: string, now: number): Promise<void>
  deleteUnheldBooks(now: number): Promise<void>
}
