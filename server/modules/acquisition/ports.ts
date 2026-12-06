// What the acquisition module reads and writes through (ADR 0024): its downloads and their
// uploads, the downloaders and their nodes, the indexers and their checks, the music sources and
// the release searches members ran, with the services each is reached at.

import type { StreamLayout } from '@server/domain/download-stream'
import type { ArchivedFile } from '@server/domain/media-file'
import type { FailureStreaks } from '@server/kernel/health'
import type { HostedUsageReader } from '@server/modules/platform'
import type { DownloadStatus } from '@shared/downloads'
import type {
  CreateDownloadInput,
  DownloaderInput,
  DownloaderKind,
  DownloadUploadStatus,
  HostedAttachment,
  IndexerInput,
  IndexerKind,
  IndexerMediaKind,
  IndexerSearchItem,
  MusicAvailabilityReason,
  MusicDownloadStatus,
  MusicSourceStatus,
  NodePublicKey,
} from '@shared/types'
import type { DownloadRecord } from './domain/download'

export type { FailureStreak, FailureStreaks } from '@server/kernel/health'
export type { HostedUsageRecord } from '@server/modules/platform'
export type { DownloadRecord, DownloadSpec } from './domain/download'
export type { DownloadStatus }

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
  submit(config: ConnectorConfig, input: CreateDownloadInput, idempotencyKey?: string): Promise<void>
}

export class DownloadSubmissionRejectedError extends Error {}
export class DownloadSubmissionUnknownError extends Error {}
export class IndexerSearchError extends Error {}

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
  /** The downloads that fetch for a request, whoever owns them, newest first. */
  listForRequest(requestId: string): Promise<DownloadRecord[]>
  /** Downloads started since `since` with a release automatic fulfilment found, counted by its indexer. */
  countByIndexerSince(since: string): Promise<Record<string, number>>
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

/** A member's search of the indexers, kept for an hour: each downloadable release with its API id. */
export interface ReleaseSearchRecord {
  id: string
  userId: string
  /** The query and target searched for; a later page must ask the same. */
  querySignature: string
  releases: { id: string; item: IndexerSearchItem }[]
  expiresAt: string
  createdAt: string
}

export interface ReleaseSearchesRepo {
  save(record: ReleaseSearchRecord): Promise<void>
  /** The member's search while it lives. */
  get(userId: string, id: string, now: number): Promise<ReleaseSearchRecord | null>
  /** The release one of the member's live searches showed under this id, and when that search expires. */
  findRelease(
    userId: string,
    releaseId: string,
    now: number,
  ): Promise<{ item: IndexerSearchItem; expiresAt: string } | null>
  /** Purges up to `limit` expired searches and says how many went. */
  purgeExpired(now: number, limit: number): Promise<number>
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

/** What a search of the indexers in priority order found. */
export interface FulfilmentSearchOutcome<T> {
  /** The first acceptable choice, from the first indexer (by priority) that had one. */
  choice: T | null
  indexerId: string | null
  /** Every release found across the indexers searched. */
  releases: IndexerSearchItem[]
  /** Whether at least one indexer answered. */
  answered: boolean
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

/** Hosted-download traffic this instance metered, per UTC month (ADR 0010); the platform reads it for the license page. */
export interface HostedUsageRepo extends HostedUsageReader {
  /** Adds to a month's counters, creating the month at zero. */
  add(period: string, input: { downloadedBytes: number; uploadedBytes: number; now: number }): Promise<void>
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

/** What a music source said about fetching one song in full. */
export interface SongAvailability {
  itemId: string
  status: MusicDownloadStatus
  reason: MusicAvailabilityReason | null
  providerCode: string | null
  providerDetails: Record<string, string | number | boolean | null>
  /** Epoch ms; null when the source gave no answer. */
  checkedAt: number | null
}

/** Whether each music source can fetch a song in full: a cache of the service's answers, shared by every member. */
export interface SongAvailabilityRepo {
  /** A source's answers for these songs. */
  forItems(musicSourceId: string, itemIds: readonly string[]): Promise<Map<string, SongAvailability>>
  save(musicSourceId: string, answers: readonly SongAvailability[]): Promise<void>
  /** Purges a removed source's answers; they say nothing about another source. */
  clear(musicSourceId: string): Promise<void>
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

export interface DownloadReconciliationQueue {
  enqueue(input: { userId: string; downloadId: string }, delaySeconds?: number): Promise<void>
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
  /**
   * Completed uploads the library holds no file for, removed files included, oldest first; an
   * upload the backfill deferred waits until its retry time.
   */
  listUnfiled(now: number, limit: number): Promise<Array<ArchivedFile & { uploadId: string }>>
  /** The torrents (info hashes, lower case) the downloads that archived these objects came from. */
  infoHashesOf(files: ReadonlyArray<{ storageId: string; objectKey: string }>): Promise<string[]>
  /** Defers the backfill's next attempt to file an upload it could not file. */
  deferFiling(uploadId: string, retryAt: number): Promise<void>
  /** Lets the backfill try the uploads of downloads of these resources again, at its next run. */
  resumeFiling(resourceKeys: readonly string[]): Promise<void>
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
