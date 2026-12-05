import type { MediaSchedule } from '@server/domain/calendar'
import type { StreamLayout } from '@server/domain/download-stream'
import type { ImportedItemState, ImportedStatus, ImportRequestState } from '@server/domain/imports'
import type { ArchivedFile } from '@server/domain/media-file'
import type { AlbumTrack } from '@server/domain/music-file'
import type { RecordingCandidate } from '@server/domain/music-match'
import type { NotificationMessage, NotificationPayload } from '@server/domain/notifications'
import type { SubtitleCandidateInfo } from '@server/domain/subtitle-search'
import type { BackgroundTaskRun } from '@shared/background-tasks'
import type { FulfilmentRules, RejectionSummary } from '@shared/fulfilment-rules'
import type { MusicChartId } from '@shared/music-charts'
import type {
  ArtistFollowScope,
  AuthorFollowFormat,
  BookAnnotationColor,
  BookAuthorRef,
  BookDetails,
  BookDiscoveryInput,
  BookEditionSummary,
  BookFormat,
  BookSearchItem,
  CalendarRange,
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
  InterfaceLanguage,
  LibraryKind,
  LibraryPageInput,
  LiveEvent,
  MediaChartPage,
  MediaCollection,
  MediaDetails,
  MediaDiscoverInput,
  MediaDiscoverPage,
  MediaExternalIds,
  MediaExternalRating,
  MediaFileMediaType,
  MediaFileQuality,
  MediaGenre,
  MediaKind,
  MediaPersonCredits,
  MediaSearchItem,
  MediaSeasonDetails,
  MediaSeasonSummary,
  MediaSourceInput,
  MediaSourceKind,
  MemberNotificationEvent,
  MetadataAddonId,
  MetadataLanguage,
  MetadataPreferences,
  MusicAlbumDetails,
  MusicAlbumOverview,
  MusicAlbumSearchItem,
  MusicArtistDetails,
  MusicArtistSearchItem,
  MusicArtworkStatus,
  MusicAvailabilityReason,
  MusicChartItem,
  MusicCollectionDetails,
  MusicCollectionKind,
  MusicCollectionProvider,
  MusicCollectionSummary,
  MusicDiscoveryInput,
  MusicDownloadQuality,
  MusicDownloadStatus,
  MusicIdSource,
  MusicIdType,
  MusicLibraryRelease,
  MusicLibraryTrack,
  MusicRecordingDetails,
  MusicReleaseKind,
  MusicReleaseSummary,
  MusicSearchItem,
  MusicSongSearchItem,
  MusicSourceStatus,
  NodePublicKey,
  NotificationChannelConfig,
  NotificationChannelKind,
  NotificationEvent,
  NotificationLanguage,
  NovelCatalogueInput,
  NovelCataloguePage,
  NovelChapter,
  NovelDetails,
  NovelPlatform,
  NovelSearchItem,
  PersonSearchItem,
  PlayerPreferences,
  PlaylistTitle,
  ReadingCard,
  RequestDownload,
  RequestFulfilmentState,
  RequestListGroup,
  RequestStatus,
  ResourcePage,
  StorageCredentialsInput,
  StorageKind,
  StorageScanCollectionType,
  StorageScanFileGuess,
  StorageScanFileMatch,
  StorageScanFileMedia,
  StorageScanFileStatus,
  StorageScanStatus,
  SubtitleLanguage,
  SubtitleMissingItem,
  SubtitlePreferences,
  SubtitleSourceId,
  WeeklyQuotas,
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
  /** A book request: the format asked for (null on an ebook request made before R17). */
  bookFormat: BookFormat | null
  status: RequestStatus
  rejectionReason: string | null
  downloadId: string | null
  /** The linked download's state, read with the request. */
  download: RequestDownload | null
  /** Who owns the linked download: the requester, or the administrator who picked it. */
  downloadOwnerId: string | null
  display: RequestDisplay
  /** A followed season fetches newly aired episodes; a followed artist gets their albums. */
  follow: boolean
  /** A followed artist or author: which of their albums or books it gets. */
  followScope: ArtistFollowScope | null
  /** A followed author: the formats each of their books is got in. */
  followFormat: AuthorFollowFormat | null
  /** A followed author: the works already out at its first check that `new` never requests; null before it. */
  followKnown: string[] | null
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
  follow?: boolean
  followScope?: ArtistFollowScope | null
  followFormat?: AuthorFollowFormat | null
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
  /** Returns null when the requester already has an open request for the same item. */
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
  setFollow(id: string, follow: boolean, now: number): Promise<RequestRecord | null>
  /** A followed author: records the works already out at its first check. */
  setFollowKnown(id: string, mediaKeys: readonly string[], now: number): Promise<void>
  /** Live approved or completed requests whose next search is due, oldest first. */
  listDue(now: number, limit: number): Promise<RequestRecord[]>
  /** Requests fulfilled since `since`, counted by the indexer their release came from. */
  countFulfilledByIndexerSince(since: number): Promise<Record<string, number>>
  /** Completes the approved request fulfilled by this download, if any; returns the ids completed. */
  completeForDownload(downloadId: string, now: number): Promise<string[]>
  /** Moves the approved request fulfilled by one download to the download that retries it. */
  moveDownload(fromDownloadId: string, toDownloadId: string, now: number): Promise<void>
  /** The requester's live requests for these media keys, newest first. */
  /** The member's requests for these items, newest first; withdrawn ones only when asked. */
  listForRequester(
    requestedByUserId: string,
    mediaKeys: readonly string[],
    options?: { includeWithdrawn?: boolean },
  ): Promise<RequestRecord[]>
  /** Live requests the given downloads fulfil. */
  listByDownloads(downloadIds: readonly string[]): Promise<RequestRecord[]>
  /** When the requester made their live requests since `since` that were not rejected, with what they asked for. */
  listMadeSince(requestedByUserId: string, since: number): Promise<Array<{ mediaKey: string; createdAt: number }>>
  /** How many live requests each user made since `since`, by user id. */
  countMadeSinceByUser(since: number): Promise<Map<string, number>>
  /** Withdraws the requester's own request while it is in one of `statuses`. */
  withdraw(id: string, requestedByUserId: string, now: number, statuses?: readonly RequestStatus[]): Promise<boolean>
}

export interface FulfilmentRulesRepo {
  get(): Promise<FulfilmentRules | null>
  put(rules: FulfilmentRules, now: number): Promise<void>
}

export interface NeverGetEntry {
  mediaKey: string
  title: string
  note: string | null
  createdAt: number
}

export interface NeverGetRepo {
  list(): Promise<NeverGetEntry[]>
  has(mediaKey: string): Promise<boolean>
  put(entry: NeverGetEntry): Promise<NeverGetEntry>
  delete(mediaKey: string): Promise<boolean>
}

/** A member's own never-get list: titles their imports never request. */
export interface MemberNeverGetRepo {
  list(userId: string): Promise<NeverGetEntry[]>
  has(userId: string, mediaKey: string): Promise<boolean>
  put(userId: string, entry: NeverGetEntry): Promise<NeverGetEntry>
  delete(userId: string, mediaKey: string): Promise<boolean>
}

export interface RequestPolicy {
  autoApprove: boolean
  weeklyQuotas: WeeklyQuotas
}

export interface RequestPoliciesRepo {
  autoApproves(userId: string): Promise<boolean>
  set(userId: string, autoApprove: boolean, now: number): Promise<void>
  /** The member's policy; a member without one needs approval and has no quotas. */
  get(userId: string): Promise<RequestPolicy>
  /** Every stored policy, by user id. */
  list(): Promise<Map<string, RequestPolicy>>
  update(userId: string, patch: Partial<RequestPolicy>, now: number): Promise<RequestPolicy>
}

export interface MemberRecord {
  id: string
  name: string
  email: string
  role: 'admin' | 'user'
  mustChangePassword: boolean
  createdAt: number
  /** The latest browser session or Jellyfin client use. */
  lastActiveAt: number | null
}

export type MemberDeviceRecord =
  | { kind: 'browser'; userAgent: string | null; lastSeenAt: number }
  | { kind: 'app'; client: string; device: string; lastSeenAt: number }

/** The members of the library: users an administrator has not removed. */
export interface MembersRepo {
  list(): Promise<MemberRecord[]>
  get(userId: string): Promise<MemberRecord | null>
  setRole(userId: string, role: 'admin' | 'user', now: number): Promise<boolean>
  /** Stops the member signing in, ends their sessions and stamps the removal; their data stays. */
  remove(userId: string, now: number): Promise<boolean>
  /** Deletes the members removed before `before`, with their data; returns how many. */
  purgeRemoved(before: number): Promise<number>
  /** Live browser sessions and Jellyfin clients, most recently seen first. */
  listDevices(userId: string): Promise<MemberDeviceRecord[]>
  /** Films and episodes the member played since `since`. */
  countPlayedSince(userId: string, since: number): Promise<number>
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

export class StaleWriteError extends Error {
  constructor() {
    super('The resource changed after it was read.')
    this.name = 'StaleWriteError'
  }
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
export interface DownloadersRepo {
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
export interface InstanceRegistrationRecord {
  id: string
  keyThumbprint: string
  /** The private JWK, encrypted with the connector credentials secret. */
  privateKeyEncrypted: string
  /** The cloud's id for the instance; null until it has registered. */
  instanceId: string | null
  /** The license the last sync returned; null for an instance without one. */
  license: CloudLicense | null
  /** The account the last sync said the instance belongs to; null while unclaimed (ADR 0011). */
  account: CloudAccount | null
  /** The cloud services the account may use, as the last sync returned them. */
  services: CloudService[]
  /** The cloud's pages for this instance, as the last sync returned them. */
  links: CloudLinks | null
  /** Why the cloud last refused the hosted-download attachment; null once it attaches. */
  hostedRefusal: HostedRefusal | null
  syncedAt: number | null
}

export interface InstanceRegistrationsRepo {
  /** The registration: the oldest live row. */
  get(): Promise<InstanceRegistrationRecord | null>
  /** Stores a new key and returns the registration, which is an older one when another was stored meanwhile. */
  create(input: {
    id: string
    keyThumbprint: string
    privateKeyEncrypted: string
    now: number
  }): Promise<InstanceRegistrationRecord>
  saveRegistration(id: string, instanceId: string, now: number): Promise<void>
  saveSync(id: string, input: CloudSync & { now: number }): Promise<void>
  saveHostedRefusal(id: string, refusal: HostedRefusal | null, now: number): Promise<void>
}

/** The instance-wide settings: the generated instance secret and what Admin › Instance sets. */
export type InstanceSettingKey =
  | 'secret'
  | 'site_origin'
  | 'mail_from'
  | 'trakt_client_id'
  /** Sealed with the connector credentials secret. */
  | 'trakt_client_secret'
  | 'music_auto_tagging'
  | 'stremio_live_stream_limit'
  | 'downloader_order'
  | 'pause_limit_minutes'
  /** Until when (epoch ms) background work leaves AirMeta alone after it said it was busy. */
  | 'metadata_busy_until'

export interface InstanceSettingsRepo {
  /** The stored values of these keys; a key without a value is left out. */
  getMany(keys: InstanceSettingKey[]): Promise<Partial<Record<InstanceSettingKey, string>>>
  /** Stores the value unless the key has one already, and returns the value the key holds. */
  getOrInsert(key: InstanceSettingKey, value: string, now: number): Promise<string>
  set(key: InstanceSettingKey, value: string, now: number): Promise<void>
  extendMetadataCooldown(until: number, now: number): Promise<void>
  delete(keys: InstanceSettingKey[]): Promise<void>
}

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

/**
 * The cloud's dashboard pages for this instance, named by stable keys: where its account
 * manages instances, where to buy each edition of Airkino for it, and each cloud service's page.
 */
export interface CloudLinks {
  manage: string
  editions: Record<string, string>
  services: Record<string, string>
}

/** The cloud account an instance belongs to. */
export interface CloudAccount {
  id: string
  name: string
}

/** A cloud service the instance's account may use, with its effective limits; a missing limit is unlimited. */
export interface CloudService {
  key: string
  endpoint: string
  limits: Record<string, number>
}

/** A license as the cloud's license sync returns it. It names the edition and unlocks features; it no longer grants cloud services. */
export interface CloudLicense {
  id: string
  edition: string
  status: string
  entitlements: string[]
  limits: Record<string, number>
  refreshAfter?: string
  /** The cloud's signed statement of the license, for offline feature checks; it authenticates nothing. */
  certificate?: string
}

/** What the cloud answers a claim with: the code an account holder approves in the cloud, and where (RFC 8628 style). */
export interface CloudClaim {
  userCode: string
  verificationUri: string
  verificationUriComplete: string
  expiresIn: number
}

/** The instance's Ed25519 key as a private JWK, and its RFC 7638 thumbprint. */
export interface InstanceKey {
  privateJwk: JsonWebKey
  thumbprint: string
}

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

export interface IndexersRepo {
  list(): Promise<IndexerRecord[]>
  get(id: string): Promise<IndexerRecord | null>
  listEnabled(): Promise<IndexerRecord[]>
  create(input: IndexerInput): Promise<IndexerRecord>
  update(id: string, input: IndexerInput, expectedUpdatedAt: string): Promise<IndexerRecord | null>
  delete(id: string, expectedUpdatedAt: string): Promise<boolean>
  setHealth(id: string, health: ConnectorHealthPatch): Promise<IndexerRecord | null>
}

export interface MediaSourceRecord {
  id: string
  description: string | null
  kind: MediaSourceKind
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
  healthStatus: ConnectorHealthStatus
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface MediaSourcesRepo {
  list(): Promise<MediaSourceRecord[]>
  get(id: string): Promise<MediaSourceRecord | null>
  findEnabled(kind: MediaSourceKind): Promise<MediaSourceRecord | null>
  create(input: MediaSourceInput): Promise<MediaSourceRecord>
  update(id: string, input: MediaSourceInput, expectedUpdatedAt: string): Promise<MediaSourceRecord | null>
  delete(id: string, expectedUpdatedAt: string): Promise<boolean>
  setHealth(id: string, health: ConnectorHealthPatch): Promise<MediaSourceRecord | null>
}

export interface MetadataAddonRecord {
  id: MetadataAddonId
  enabled: boolean
  apiKey: string | null
  updatedAt: string | null
}

/** The optional metadata providers and the instance's metadata preferences. */
export interface MetadataSettingsRepo {
  listAddons(): Promise<MetadataAddonRecord[]>
  saveAddon(id: MetadataAddonId, input: { enabled: boolean; apiKey: string | null }): Promise<MetadataAddonRecord>
  getPreferences(): Promise<MetadataPreferences>
  savePreferences(input: Partial<MetadataPreferences>): Promise<MetadataPreferences>
  /** A member's own display language; null when they take the instance's. */
  getMemberLanguage(userId: string): Promise<MetadataLanguage | null>
  saveMemberLanguage(userId: string, language: MetadataLanguage | null): Promise<void>
}

/** The fanart.tv lookup: a film by its TMDB id, a series by its TVDB id. */
export type FanartTitle = { kind: 'movie'; tmdbId: number } | { kind: 'tv'; tvdbId: string }

export interface BangumiSubject {
  id: number
  name: string
  nameCn: string | null
  score: number | null
  imageUrl: string | null
}

/** Where a keyed add-on reads: AirMeta without a key, or the provider itself with the administrator's. */
export interface AddonTarget {
  baseUrl: string
  apiKey: string | null
}

/**
 * Where Bangumi is read: AirMeta's mirror, or Bangumi's public API. Bangumi searches only by
 * POST and AirMeta serves that search as a GET, so unlike other targets this one says which.
 */
export interface BangumiTarget {
  baseUrl: string
  viaAirMeta: boolean
}

/** The optional providers' own APIs. Each method throws when the provider cannot answer. */
export interface MetadataAddonsProvider {
  /** IMDb, Rotten Tomatoes and Metacritic scores for an IMDb id. */
  omdbRatings(target: AddonTarget, imdbId: string): Promise<{ title: string | null; ratings: MediaExternalRating[] }>
  /** The best title logo, preferring `language` (a two-letter code) and then English. */
  fanartLogo(target: AddonTarget, title: FanartTitle, language: string | null): Promise<string | null>
  /** A music artist's best wide background and square photo, by MusicBrainz id; each null when fanart.tv has none. */
  fanartArtist(
    target: AddonTarget,
    artistMbid: string,
  ): Promise<{ backgroundUrl: string | null; photoUrl: string | null }>
  /** Scores MDBList aggregates for an IMDb id, such as Letterboxd and Trakt. */
  mdblistRatings(
    target: AddonTarget,
    kind: 'movie' | 'show',
    imdbId: string,
  ): Promise<{ title: string | null; ratings: MediaExternalRating[] }>
  /** The anime Bangumi lists under this name, best match first; null when none. */
  bangumiSearch(target: BangumiTarget, name: string): Promise<BangumiSubject | null>
  bangumiSubject(target: BangumiTarget, id: number): Promise<BangumiSubject>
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

export interface MediaSubscriptionRecord {
  id: string
  userId: string
  subjectType: 'music_collection' | 'movie' | 'tv'
  subjectKey: string
  enabled: boolean
  lastEvaluatedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface MediaSubscriptionsRepo {
  find(
    userId: string,
    subjectType: MediaSubscriptionRecord['subjectType'],
    subjectKey: string,
  ): Promise<MediaSubscriptionRecord | null>
  get(id: string): Promise<MediaSubscriptionRecord | null>
  upsertMusicCollection(userId: string, collectionId: string, input: { now: string }): Promise<MediaSubscriptionRecord>
  disable(userId: string, id: string, now: string): Promise<MediaSubscriptionRecord | null>
  markEvaluated(id: string, evaluatedAt: string): Promise<void>
  /** Every playlist with automatic requests on. */
  listEnabledMusicCollections(): Promise<MediaSubscriptionRecord[]>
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

/** TVmaze, read for the times episodes air. */
export interface AirTimeProvider {
  /**
   * The air instants of a series' episodes by `s<season>e<episode>`, found by its TheTVDB or IMDb id.
   * Empty when TVmaze does not know the series or cannot be reached.
   */
  airTimes(baseUrl: string, ids: { tvdb: number | null; imdb: string | null }): Promise<Map<string, string>>
}

/** ani.zip's anime episode mappings, read to place an episode its file numbers from the start of the series. */
export interface AnimeEpisodeProvider {
  /**
   * When the series' episode with this absolute number aired, and how many of its episodes aired
   * earlier that same day; null when ani.zip does not know the series, the episode or its date.
   */
  airing(
    baseUrl: string,
    tmdbId: number,
    absoluteNumber: number,
  ): Promise<{ date: string; sameDayBefore: number } | null>
}

/** A metadata provider whose API Airkino reads: directly, or through the AirMeta mirror. */
export type MetadataProviderId =
  | 'tmdb'
  | 'musicbrainz'
  | 'coverartarchive'
  | 'openlibrary'
  | 'omdb'
  | 'fanart'
  | 'mdblist'
  | 'listenbrainz'
  | 'deezer'
  | 'applemusic'
  | 'kworb'
  | 'wikidata'
  | 'wikipedia'
  | 'tvmaze'
  | 'anizip'
  | 'bangumi'
  | 'qidian'
  | 'jjwxc'
  | 'doubanbook'
  | 'googlebooks'

/**
 * Where to send one provider's API requests. The base URL is either the provider's own API
 * or the cloud mirror of it; adapters read both the same way and never know which one it is.
 */
export interface SourceTarget {
  baseUrl: string
  signal?: AbortSignal
  /** The provider's own credentials, present only when the admin brought them. */
  auth?: { apiKey: string }
  language: string
  /**
   * Posters and title logos prefer the language's own version (the default). False prefers
   * the original or English art.
   */
  localizedArtwork?: boolean
  /** Titles show in their original language: `language` is then the fallback for the rest. */
  originalLanguage?: boolean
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

export interface MetadataReadOptions {
  signal?: AbortSignal
  /** Collect a busy response in the caller instead of recording this read on its own. */
  onBusy?: (retryAfterSeconds: number) => void
}

/** AirMeta, the metadata mirror the official mode reads. */
export interface MetadataCloud {
  /** The base URL the cloud mirrors this provider's API at, or undefined when it does not. */
  baseUrl(provider: MetadataProviderId): string | undefined
  /** The providers the cloud says it mirrors; empty when it cannot be reached. */
  providers(options?: MetadataReadOptions): Promise<MetadataProviderId[]>
  /**
   * Reads many mirrored paths in one request (AirMeta's `POST /v1/batch`), one answer per read in
   * order. Never throws: a read the cloud refuses or cannot answer comes back with that status
   * (429 when the client's budget is spent, 502 when the cloud cannot be reached), the rest intact.
   */
  batch(reads: MetadataRead[], options?: MetadataReadOptions): Promise<MetadataReadResult[]>
}

/** AirMeta's own services besides the providers it mirrors: `ids` maps music services' ids to MusicBrainz. */
export type AirMetaService = 'ids'

/** One read of a mirrored provider or of AirMeta's own service: its path under `/v1/<provider>/`, with the query. */
export interface MetadataRead {
  provider: MetadataProviderId | AirMetaService
  path: string
}

/** A song, album or artist of a music service, by its id there, with what the service calls it. */
export interface MusicIdQuery {
  source: MusicIdSource
  type: MusicIdType
  id: string
  title?: string
  artist?: string
}

/** What AirMeta knows of a music service's item: its MusicBrainz ids (null while unmatched), title and artist. */
export interface MusicIdMatch {
  musicbrainz: { recording: string | null; releaseGroup: string | null; artist: string | null } | null
  title: string | null
  artist: string | null
}

/** AirMeta's map of Deezer, Spotify and Apple Music ids to MusicBrainz ids. */
export interface MusicIdMap {
  /**
   * Each item's match, in order: null where the service has no such item, undefined where AirMeta
   * could not answer for it. Throws when AirMeta cannot be reached.
   */
  match(queries: MusicIdQuery[], options?: MetadataReadOptions): Promise<(MusicIdMatch | null | undefined)[]>
}

/** A book by its ISBN-13 or its Douban id, the ids AirMeta maps to Open Library. */
export interface BookIdQuery {
  source: 'isbn' | 'douban'
  id: string
}

/** What AirMeta knows of a book: its Open Library work (null while Open Library does not hold it) and ISBN-13s. */
export interface BookIdMatch {
  openLibraryWork: string | null
  isbn13: string[]
  title: string | null
  author: string | null
}

/** AirMeta's map of ISBNs and Douban books to Open Library works. */
export interface BookIdMap {
  /** The book's match; null where the id names no book, undefined where AirMeta could not answer. */
  match(query: BookIdQuery): Promise<BookIdMatch | null | undefined>
  /**
   * The Open Library author (`OL…A`) a Douban author is; null while AirMeta matches them to none,
   * undefined where AirMeta could not answer.
   */
  matchAuthor(query: { source: 'douban'; id: string }): Promise<string | null | undefined>
}

export interface MetadataReadResult {
  status: number
  body: unknown
  /** Present when AirMeta refused this read while busy. */
  retryAfterSeconds?: number
}

/** An image found for a music album or artist: the full size and one for cards. */
export interface MusicArtwork {
  imageUrl: string
  thumbnailUrl: string
}

/** An album looked for on Deezer: the key it is kept under, and its title and artist. */
export interface AlbumArtworkQuery {
  key: string
  deezerAlbumId?: string
  title: string
  artist: string | null
}

/** An artist looked for on Deezer, with the Deezer ids MusicBrainz links when it has them. */
export interface ArtistArtworkQuery {
  key: string
  name: string
  deezerIds?: string[]
}

/** Deezer's official album covers and artist photos. */
export interface MusicArtworkProvider {
  /**
   * Each album's cover, in order: null where Deezer has no album with that title by that artist,
   * undefined where Deezer could not be read. Throws when AirMeta cannot be reached.
   */
  albumCovers(
    albums: AlbumArtworkQuery[],
    options?: MetadataReadOptions & { singleBatch?: boolean },
  ): Promise<(MusicArtwork | null | undefined)[]>
  /** Each artist's photo, in order, likewise: null where Deezer has no photo of an artist of that name. */
  artistPhotos(
    artists: ArtistArtworkQuery[],
    options?: MetadataReadOptions,
  ): Promise<(MusicArtwork | null | undefined)[]>
}

/** A kept album cover or artist photo lookup result (`missing` remembers no artwork until `expiresAt`). */
export interface MusicArtworkRecord {
  subjectKey: string
  status: MusicArtworkStatus
  imageUrl: string | null
  thumbnailUrl: string | null
  checkedAt: number
  expiresAt: number
}

/** Kept album covers and artist photos, keyed by subject key. */
export interface MusicArtworkRepo {
  find(keys: string[]): Promise<Map<string, MusicArtworkRecord>>
  save(records: MusicArtworkRecord[], now: number): Promise<void>
}

/** Kept artist profile extras (wide background, fallback photo, biography) for one MusicBrainz artist. */
export interface MusicArtistProfileRecord {
  artistKey: string
  status: MusicArtworkStatus
  backgroundUrl: string | null
  photoUrl: string | null
  biography: MusicArtistDetails['biography']
  checkedAt: number
  expiresAt: number
}

/** Kept artist profiles (fanart.tv + Wikidata/Wikipedia), keyed by MusicBrainz artist key. */
export interface MusicArtistProfilesRepo {
  get(artistKey: string): Promise<MusicArtistProfileRecord | null>
  save(record: MusicArtistProfileRecord, now: number): Promise<void>
}

/**
 * Which Deezer chart to read: what it ranks, in which genre (0 is every genre), and the page. A
 * genre's artists are the artists of its song chart, ranked by their best position.
 */
export interface MusicChartQuery {
  kind: 'albums' | 'tracks' | 'artists'
  genreId: number
  page: number
  pageSize: number
}

/** Deezer's music charts and newest releases. */
export interface MusicChartProvider {
  /** One page of a chart. Throws MusicProviderError when Deezer cannot be read. */
  chart(query: MusicChartQuery): Promise<ResourcePage<MusicChartItem>>
  /** One page of the newest albums Deezer's editors list. Throws likewise. */
  newReleases(input: { page: number; pageSize: number }): Promise<ResourcePage<MusicChartItem>>
}

export interface MusicCountryChartQuery {
  /** The storefront's two-letter code, e.g. `cn`. */
  country: string
  kind: 'albums' | 'songs'
  page: number
  pageSize: number
}

/** Apple Music's most played albums and songs in one country. */
export interface MusicCountryChartProvider {
  /** One page of the country's chart. Throws MusicProviderError when Apple Music cannot be read. */
  chart(query: MusicCountryChartQuery): Promise<ResourcePage<MusicChartItem>>
}

export interface SpotifyChartQuery {
  /** The country's two-letter code, e.g. `jp`. */
  country: string
  page: number
  pageSize: number
}

/** A song of a Spotify chart to find a cover for, with the MusicBrainz album AirMeta files it under. */
export interface SpotifySongCoverQuery {
  country: string
  songs: { item: MusicChartItem; releaseGroup: string | null }[]
  /** Whether Deezer may be read for a song's cover. */
  withDeezer: boolean
  /** Whether the country's Apple Music chart may be read for a song's cover. */
  withAppleMusic: boolean
}

/** Spotify's daily song chart of a country, read from kworb.net. */
export interface SpotifyChartProvider {
  /** One page of the chart, without covers. Throws MusicProviderError when kworb.net cannot be read. */
  chart(query: SpotifyChartQuery): Promise<ResourcePage<MusicChartItem>>
  /**
   * The songs, in order, each with a cover as far as one can be read: its MusicBrainz album's on the
   * Cover Art Archive, else the very song's on the country's Apple Music chart, else on Deezer.
   */
  covers(query: SpotifySongCoverQuery): Promise<MusicChartItem[]>
}

export interface MusicChartSnapshotKey {
  chartId: MusicChartId
  scope: string
}

export interface MusicChartSnapshotRecord extends MusicChartSnapshotKey {
  id: string
  entries: MusicChartItem[]
  totalResults: number
  refreshedAt: number | null
  lastReadAt: number | null
  nextRefreshAt: number
  lastErrorAt: number | null
  consecutiveFailures: number
}

/** Kept snapshots of resolved music charts in D1, so views read locally without asking AirMeta. */
export interface MusicChartSnapshotsRepo {
  enqueue(key: MusicChartSnapshotKey, id: string, now: number): Promise<void>
  get(key: MusicChartSnapshotKey): Promise<MusicChartSnapshotRecord | null>
  listDue(now: number, limit: number, readSince: number, laneKey: string): Promise<MusicChartSnapshotKey[]>
  markRead(key: MusicChartSnapshotKey, now: number): Promise<void>
  save(input: {
    id: string
    chartId: MusicChartId
    scope: string
    entries: MusicChartItem[]
    totalResults: number
    refreshedAt: number
    nextRefreshAt: number
    lastReadAt?: number
    now: number
  }): Promise<void>
  recordFailure(
    input: MusicChartSnapshotKey & { id: string; nextRefreshAt: number; failedAt: number; lastReadAt?: number },
  ): Promise<void>
}

/** A MusicBrainz artist, with the ids other sites know them by, before their photo and biography are added. */
export type MusicArtistLookup = Omit<MusicArtistDetails, 'photoUrl' | 'backgroundUrl' | 'biography'> & {
  /** Deezer artist ids from MusicBrainz's links; an artist can have several. */
  deezerIds: string[]
  wikidataId: string | null
}

export interface ArtistAlbumsProvider {
  read(mbid: string): Promise<{ photoUrl: string | null; albums: MusicArtistDetails['albums'] }>
}

/** Where an artist's biography is read: AirMeta's mirrors, absent when AirMeta does not list one. */
export interface ArtistProfileSources {
  wikidata?: string
  wikipedia?: string
}

/** Reads an artist's biography (Wikidata → English Wikipedia). Never throws. */
export interface ArtistProfileProvider {
  profile(
    sources: ArtistProfileSources,
    artist: Pick<MusicArtistLookup, 'wikidataId'>,
  ): Promise<Pick<MusicArtistDetails, 'biography'>>
  /**
   * A person's Wikidata item: their English Wikipedia summary, and the Douban ids it holds for them
   * (P6441: book-author and person ids). Never throws.
   */
  person(
    sources: ArtistProfileSources,
    wikidataId: string,
  ): Promise<{ biography: MusicArtistDetails['biography']; doubanIds: string[] }>
}

/** The targets music catalog requests use: MusicBrainz, and Cover Art Archive for covers. */
export interface MusicSourceTargets {
  musicbrainz: SourceTarget
  coverArt: SourceTarget
  /** ListenBrainz charts: AirMeta's mirror when it lists ListenBrainz, otherwise ListenBrainz itself; null while it is off. */
  listenBrainzBaseUrl: string | null
}

export interface MediaProvider {
  search(source: SourceTarget, query: string): Promise<MediaSearchItem[]>
  searchPage(source: SourceTarget, input: { query: string; page: number; kind?: MediaKind }): Promise<MediaDiscoverPage>
  chartPage(
    source: SourceTarget,
    input: { chart: 'trending' | 'popular'; kind?: MediaKind; period?: 'day' | 'week'; page: number },
  ): Promise<MediaChartPage>
  trending(source: SourceTarget): Promise<MediaSearchItem[]>
  popular(source: SourceTarget, kind: MediaKind): Promise<MediaSearchItem[]>
  discover(source: SourceTarget, input: Omit<MediaDiscoverInput, 'language'>): Promise<MediaDiscoverPage>
  genres(source: SourceTarget, kind: MediaKind): Promise<MediaGenre[]>
  summary(source: SourceTarget, kind: MediaKind, id: number): Promise<MediaSearchItem>
  summaries?(
    source: SourceTarget,
    titles: readonly TmdbTitleRef[],
  ): Promise<Array<PromiseSettledResult<MediaSearchItem>>>
  details(source: SourceTarget, kind: MediaKind, id: number, watchRegion: string): Promise<MediaDetails>
  /** Slower per-title reads: collection, director's films, and original-language TMDB logo fallback. */
  titleExtras(source: SourceTarget, kind: MediaKind, id: number): Promise<TmdbTitleExtras>
  /** Season summaries of a series from one TMDB details read without enrichment. */
  seasons(source: SourceTarget, id: number): Promise<MediaSeasonSummary[]>
  season(source: SourceTarget, id: number, seasonNumber: number): Promise<MediaSeasonDetails>
  personCredits(source: SourceTarget, id: number): Promise<MediaPersonCredits>
  /** People whose name matches, most popular first. */
  searchPeople(source: SourceTarget, query: string): Promise<PersonSearchItem[]>
  /** A TMDB film series with every part, oldest first; null when TMDB knows no such collection. */
  collection(source: SourceTarget, id: number): Promise<TmdbCollection | null>
  watchClickouts(kind: MediaKind, id: number, watchRegion: string): Promise<Record<string, string>>
  /**
   * A title's dated releases (films) or episodes (series). For a series only the
   * seasons that can overlap `range` are read; events are not filtered by it.
   */
  schedule(source: SourceTarget, kind: MediaKind, id: number, range: CalendarRange): Promise<MediaSchedule>
  /** Optional batched schedule lookup (e.g. through AirMeta `/v1/batch`), returning settled results in order. */
  schedules?(
    source: SourceTarget,
    reads: ReadonlyArray<{ kind: MediaKind; id: number; range: CalendarRange }>,
  ): Promise<Array<PromiseSettledResult<MediaSchedule>>>
  /** The title's IMDb id, or null when TMDB knows none. */
  imdbId(source: SourceTarget, kind: MediaKind, id: number): Promise<string | null>
  /** The film or series TMDB knows by this IMDb id, or null when it knows none. */
  findByImdbId(source: SourceTarget, imdbId: string): Promise<ImdbTitle | null>
  /** A public TMDB list (themoviedb.org/list/<id>), every page; null when TMDB knows no such list. */
  list(source: SourceTarget, id: string): Promise<{ name: string; items: TmdbTitleRef[] } | null>
  /** Throws when the source is unreachable or its credentials are invalid. */
  probe(target: SourceTarget): Promise<void>
}

/** Lightweight facts from a title's core TMDB read, kept for its follow-up extras request. */
export interface MediaDetailsCoreFacts {
  kind: MediaKind
  id: number
  title: string
  originalTitle: string
  language: string | null
  originalLanguageCode: string | null
  genres: string[]
  ids: MediaExternalIds
  collectionId: number | null
  directorId: number | null
  logoUrl: string | null
  hasPreferredLogo: boolean
}

/** TMDB-side extras for a title page, returned with the core facts add-ons need. */
export interface TmdbTitleExtras {
  facts: MediaDetailsCoreFacts
  collection: MediaCollection | null
  directorFilms: MediaSearchItem[]
  /** Original-language TMDB logo fallback when core lacked a preferred logo; null otherwise. */
  logoUrl: string | null
}

/** A TMDB film series (Dune), as TMDB describes it. */
export interface TmdbCollection {
  id: number
  name: string
  overview: string | null
  posterUrl: string | null
  backdropUrl: string | null
  /** Oldest first. */
  parts: Array<{ media: MediaSearchItem; releaseDate: string | null }>
}

/**
 * A web novel platform's novels, read through AirMeta's mirror at `baseUrl` (ADR 0018). Throws
 * NovelProviderError: 404 when the platform has no such novel, else the mirror could not be read.
 */
export interface NovelProvider {
  chapters(baseUrl: string, platform: NovelPlatform, id: string): Promise<NovelChapter[]>
}

export interface NovelCatalogueProvider {
  managed(options?: MetadataReadOptions): Promise<boolean>
  chart(platform: NovelPlatform, board: string, key: string | null, language?: string): Promise<NovelSearchItem[]>
  genres(platform: NovelPlatform, key: string | null): Promise<Array<{ zh: string; en: string | null }>>
  browse(input: NovelCatalogueInput, key: string | null, language?: string): Promise<NovelCataloguePage>
  search(
    query: string,
    key: string | null,
    language?: string,
    options?: MetadataReadOptions,
  ): Promise<NovelSearchItem[]>
  novel(platform: NovelPlatform, id: string, key: string | null, language?: string): Promise<NovelDetails>
}

/**
 * Many novels' chapter directories in one go, through AirMeta's batch endpoint, read where main
 * reads a novel's chapters. Never throws: a list that could not be read comes back null, in its place.
 */
export interface NovelChapterListsReader {
  read(novels: Array<{ platform: NovelPlatform; id: string }>): Promise<Array<NovelChapter[] | null>>
}

/** A member's follow of a web novel (ADR 0018). Times are epoch milliseconds. */
export interface NovelFollowRecord {
  id: string
  userId: string
  mediaKey: string
  title: string
  author: string
  coverUrl: string | null
  /** Chapters that appeared since the member last opened the novel. */
  newChapters: number
  /** When the novel turned finished and the follow ended; null while it is followed. */
  endedAt: number | null
  createdAt: number
}

/** What the follow check last saw of a followed novel, shared by its followers. */
export interface NovelWatchRecord {
  mediaKey: string
  lastChapterId: string | null
  lastChapterTitle: string | null
  chapterCount: number
  checkedAt: number
}

export interface NovelFollowsRepo {
  listForUser(userId: string): Promise<NovelFollowRecord[]>
  get(userId: string, mediaKey: string): Promise<NovelFollowRecord | null>
  /** Adds the follow, or starts an ended one again with no new chapters; returns it as stored. */
  follow(record: NovelFollowRecord): Promise<NovelFollowRecord>
  unfollow(userId: string, mediaKey: string): Promise<boolean>
  markSeen(userId: string, mediaKey: string): Promise<boolean>
  /** The members following the novel now. */
  listFollowers(mediaKey: string): Promise<string[]>
  getWatch(mediaKey: string): Promise<NovelWatchRecord | null>
  /** Records the watch only when the novel has none yet. */
  startWatch(record: NovelWatchRecord): Promise<void>
  /** Followed novels not checked since `checkedBefore`, longest waiting first. */
  listDueWatches(checkedBefore: number, limit: number): Promise<NovelWatchRecord[]>
  /**
   * Records a check: the newest chapter seen, and adds `added` to every live follow's count. The
   * novel's details refresh its follows' copy; null (it could not be read) leaves them.
   */
  recordCheck(
    watch: NovelWatchRecord,
    added: number,
    novel: { title: string; author: string; coverUrl: string | null } | null,
  ): Promise<void>
  /** The novel turned finished: ends its live follows, adding `added` to their counts, and drops its watch. */
  endFollows(mediaKey: string, added: number, now: number): Promise<void>
  /** Drops the watch of a novel nobody follows any more. */
  dropWatchIfUnfollowed(mediaKey: string): Promise<void>
}

export class NovelProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'NovelProviderError'
  }
}

export class BookProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message)
    this.name = 'BookProviderError'
  }
}

export interface BookProvider {
  search(source: SourceTarget, query: string, page: number, pageSize: number): Promise<ResourcePage<BookSearchItem>>
  discover(source: SourceTarget, input: BookDiscoveryInput): Promise<ResourcePage<BookSearchItem>>
  details(source: SourceTarget, mediaKey: string): Promise<BookDetails>
  /** An Open Library author by their id (`OL23919A`); a `BookProviderError` 404 for none. */
  author(source: SourceTarget, id: string): Promise<OpenLibraryAuthor>
  /** The works Open Library credits to the author with this id, the most-edited first, or the newest first. */
  authorWorks(
    source: SourceTarget,
    id: string,
    page: number,
    pageSize: number,
    order?: 'editions' | 'newest',
  ): Promise<ResourcePage<BookSearchItem>>
  editions(
    source: SourceTarget,
    mediaKey: string,
    page: number,
    pageSize: number,
  ): Promise<ResourcePage<BookEditionSummary>>
  /** Throws when Open Library is unreachable through this target. */
  probe(source: SourceTarget): Promise<void>
}

/** An Open Library author record. */
export interface OpenLibraryAuthor {
  id: string
  name: string
  alternateNames: string[]
  birthYear: number | null
  deathYear: number | null
  bio: string | null
  photoUrl: string | null
  wikidataId: string | null
}

/** A Douban author's page of books, as AirMeta's mirror of `book.douban.com/author/<id>/books` gives it. */
export interface DoubanAuthorWorks {
  /** The book-author id. */
  id: string
  /** Their person page (`personage/<id>`), which has their photo and biography; null when they have none. */
  personageId: string | null
  name: string
  /** How many books Douban lists for them. */
  total: number
  /** How many books a page holds. */
  pageSize: number
  items: DoubanBookHit[]
}

/** A Douban person page: the photo and biography of an author. */
export interface DoubanPersonage {
  id: string
  name: string
  latinName: string | null
  photoUrl: string | null
  bio: string | null
  birthYear: number | null
}

/** A Douban Book edition, as AirMeta's mirror of its page gives it. */
export interface DoubanBookEdition {
  id: string
  title: string
  subtitle: string | null
  originalTitle: string | null
  authors: string[]
  /** The authors with their author page ids (`douban-<book-author id>`), in `authors`' order. */
  authorRefs: BookAuthorRef[]
  translators: string[]
  publisher: string | null
  publishDate: string | null
  pages: number | null
  isbn: string | null
  series: string | null
  /** Out of 10; null while too few readers rated it. */
  rating: number | null
  votes: number | null
  coverUrl: string | null
  summary: string | null
}

/** One book a Douban search finds. */
/** The Douban book lists Discover shows: the Top 250 and new books (新书速递). */
export type DoubanBookList = 'top250' | 'latest'

export interface DoubanBookHit {
  id: string
  title: string
  authors: string[]
  year: number | null
  coverUrl: string | null
  rating: number | null
  votes: number | null
}

/** A Google Books volume. */
export interface GoogleBooksVolume {
  id: string
  title: string
  authors: string[]
  publisher: string | null
  publishedDate: string | null
  description: string | null
  pageCount: number | null
  /** Out of 5. */
  averageRating: number | null
  ratingsCount: number | null
  isbns: string[]
  language: string | null
  coverUrl: string | null
}

/**
 * Reads Douban Book (only through AirMeta) and Google Books. Lookups by ISBN and searches never
 * throw: a book either source cannot answer for comes back null or empty. Reading a Douban book by
 * its own id throws a `BookProviderError`, since a page shows that book alone.
 */
export interface BookAddonsProvider {
  doubanByIsbn(baseUrl: string, isbn: string): Promise<DoubanBookEdition | null>
  doubanBook(baseUrl: string, id: string): Promise<DoubanBookEdition>
  doubanSearch(baseUrl: string, query: string, options?: MetadataReadOptions): Promise<DoubanBookHit[]>
  /**
   * A Douban book list AirMeta keeps warm, in its order: the Top 250 from `start` (twenty-five a
   * page), or new books (新书速递, one page). Throws a `BookProviderError` when it cannot be read.
   */
  doubanList(baseUrl: string, list: DoubanBookList, start: number): Promise<DoubanBookHit[]>
  /**
   * A page (from 1) of a Douban author's books, Douban's order or the newest first; a
   * `BookProviderError` 404 for an author Douban does not have.
   */
  doubanAuthorWorks(baseUrl: string, id: string, page: number, order?: 'newest'): Promise<DoubanAuthorWorks>
  /** A Douban person's photo and biography; null when it cannot be read. */
  doubanPersonage(baseUrl: string, id: string): Promise<DoubanPersonage | null>
  googleByIsbn(baseUrl: string, isbn: string): Promise<GoogleBooksVolume | null>
  /**
   * A Douban cover image, read with the Referer Douban's image host asks for (it refuses pages of
   * other sites); null for a URL that is not a Douban cover or that cannot be read.
   */
  doubanCover(url: string): Promise<Response | null>
}

export class MusicProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
  ) {
    super(message)
    this.name = 'MusicProviderError'
  }
}

export interface MusicSearchInput {
  q?: string
  artist?: string
  title?: string
  genre?: string
  releaseType?: 'album' | 'ep' | 'single'
  year?: string
  page: number
  pageSize: number
}

export interface MusicProvider {
  search(
    source: MusicSourceTargets,
    input: MusicSearchInput,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<ResourcePage<MusicAlbumSearchItem>>
  discover(source: MusicSourceTargets, input: MusicDiscoveryInput): Promise<ResourcePage<MusicSearchItem>>
  details(source: MusicSourceTargets, mediaKey: string): Promise<MusicAlbumDetails>
  /**
   * An album (`musicbrainz:release-group:<mbid>`) from one read, without tracks: `details` less the
   * second read of its preferred edition, which the caller reads apart when it wants the tracks.
   */
  album(source: MusicSourceTargets, mediaKey: string): Promise<MusicAlbumOverview>
  /** A MusicBrainz artist (`musicbrainz:artist:<mbid>`) with their albums. */
  artist(
    source: MusicSourceTargets,
    mediaKey: string,
    options?: { includeAlbums?: boolean },
  ): Promise<MusicArtistLookup>
  editions(
    source: MusicSourceTargets,
    mediaKey: string,
    page: number,
    pageSize: number,
  ): Promise<ResourcePage<MusicReleaseSummary>>
  recording(source: MusicSourceTargets, mediaKey: string): Promise<MusicRecordingDetails>
  /** Recordings MusicBrainz finds by title and artist, most relevant first. */
  findRecordings(
    source: MusicSourceTargets,
    input: { title: string; artist: string | null },
  ): Promise<RecordingCandidate[]>
  /** Throws when MusicBrainz is unreachable through this target. */
  probe(target: SourceTarget): Promise<void>
  /** Artists MusicBrainz finds by name, most relevant first. */
  searchArtists(
    source: MusicSourceTargets,
    query: string,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<MusicArtistSearchItem[]>
  /** Songs MusicBrainz finds for a search such as "title artist", most relevant first. */
  searchSongs(
    source: MusicSourceTargets,
    query: string,
    artworkLimit?: number,
    options?: MetadataReadOptions,
  ): Promise<MusicSongSearchItem[]>
}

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
export interface StoragesRepo {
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

/** A TMDB film or series found by its IMDb id. */
export interface ImdbTitle {
  kind: MediaKind
  tmdbId: number
  title: string
  originalTitle: string | null
  year: string | null
}

export interface StremioTokenRecord {
  userId: string
  /** Random id the token is derived from with a server secret; replaced when the token is reset. */
  tokenId: string
  tokenHash: string
  createdAt: number
}

export interface StremioTokensRepo {
  get(userId: string): Promise<StremioTokenRecord | null>
  getByHash(tokenHash: string): Promise<StremioTokenRecord | null>
  /** Creates the user's token, or replaces it when one exists. */
  put(record: StremioTokenRecord): Promise<void>
  /** Creates the user's token unless one exists; returns the stored one. */
  ensure(record: StremioTokenRecord): Promise<StremioTokenRecord>
}

/** An album the music index holds, named by MusicBrainz (instance-wide). */
export interface MusicLibraryAlbumRecord {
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
  listTracks(albumKey?: string): Promise<MusicLibraryTrackRow[]>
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
export interface MediaServerUser {
  id: string
  name: string
  role: 'admin' | 'user'
}

export interface AppPasswordRecord {
  id: string
  userId: string
  name: string
  lastUsedAt: number | null
  createdAt: number
  updatedAt: number
}

/** The Jellyfin client a session was opened from, as it describes itself. */
export interface AppPasswordClient {
  client: string | null
  device: string | null
  deviceId: string | null
  version: string | null
}

export interface AppPasswordsRepo {
  create(record: AppPasswordRecord, secretHash: string): Promise<void>
  listForUser(userId: string): Promise<AppPasswordRecord[]>
  /** Revokes a live password and with it every session opened with it. False when there is none. */
  delete(userId: string, id: string, now: number): Promise<boolean>
  /** The live password with this secret, and its owner when the owner is not disabled. */
  findBySecret(secretHash: string): Promise<{ password: AppPasswordRecord; user: MediaServerUser } | null>
  /** Opens a session for a password and records that the password was used. */
  createSession(input: {
    id: string
    appPasswordId: string
    tokenHash: string
    client: AppPasswordClient
    now: number
  }): Promise<void>
  /** The owner of a session that is open, whose password is live and whose owner is not disabled. */
  findSessionUser(tokenHash: string): Promise<MediaServerUser | null>
  revokeSession(tokenHash: string, now: number): Promise<void>
  getUser(userId: string): Promise<MediaServerUser | null>
  listUsers(): Promise<MediaServerUser[]>
}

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

/** A member's account-wide preferences that travel with them across devices. */
export interface AccountPreferencesRepo {
  getInterfaceLanguage(userId: string): Promise<InterfaceLanguage | null>
  setInterfaceLanguage(userId: string, language: InterfaceLanguage | null): Promise<void>
}

export interface PlayerPreferencesRepo {
  get(userId: string): Promise<PlayerPreferences | null>
  set(userId: string, preferences: PlayerPreferences, updatedAt: string): Promise<void>
}

// ─── Fetched subtitles (Admin › Metadata › Subtitles) ───────────────────────

/** The subtitle preferences as stored, with the translation key still encrypted. */
export interface SubtitlePreferencesRecord extends Omit<SubtitlePreferences, 'translation'> {
  translation: {
    enabled: boolean
    baseUrl: string | null
    model: string
    keyEncrypted: string | null
    keyHint: string | null
  }
}

export interface SubtitleSourceRecord {
  id: SubtitleSourceId
  enabled: boolean
  credentialsEncrypted: string | null
  username: string | null
  status: 'ok' | 'quota' | 'error' | null
  message: string | null
  resetAt: string | null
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

export interface SubtitleSettingsRepo {
  getPreferences(): Promise<SubtitlePreferencesRecord>
  savePreferences(record: SubtitlePreferencesRecord): Promise<void>
  listSources(): Promise<SubtitleSourceRecord[]>
  saveSource(record: SubtitleSourceRecord): Promise<void>
  setSourceStatus(
    id: SubtitleSourceId,
    status: Pick<SubtitleSourceRecord, 'status' | 'message' | 'resetAt'>,
  ): Promise<void>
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

export interface SubtitleSourceCredentials {
  apiKey: string
  username?: string
  password?: string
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

// ─── Notifications ──────────────────────────────────────────────────────────

/** A notification channel: an administrator's (userId null) or a member's own. */
export interface NotificationChannelRecord {
  id: string
  userId: string | null
  kind: NotificationChannelKind
  label: string
  /** The settings stored in the clear: everything but the kind's credentials. */
  config: NotificationChannelConfig
  /** The kind's credentials (NOTIFICATION_SECRET_FIELDS), sealed; opened only to send. */
  secretsEncrypted: string | null
  /** The credentials masked, for showing them without opening them. */
  secretHints: NotificationChannelConfig
  language: NotificationLanguage
  /** A member's channel: the events they want on it. Null on an administrator's channel. */
  events: MemberNotificationEvent[] | null
  createdAt: number
  updatedAt: number
  lastSentAt: number | null
  lastError: string | null
}

export type NotificationDeliveryStatus = 'pending' | 'sending' | 'sent' | 'failed'

/** One notification on its way to one channel. */
export interface NotificationDeliveryRecord {
  id: string
  channelId: string
  event: NotificationEvent
  /** Deliveries with the same key wait together and go out as one (new episodes of a season). */
  groupKey: string | null
  payload: NotificationPayload
  status: NotificationDeliveryStatus
  attempts: number
  deliverAfter: number
  createdAt: number
  sentAt: number | null
  error: string | null
}

export interface NotificationsRepo {
  /** The administrators' channels, oldest first. */
  listChannels(): Promise<NotificationChannelRecord[]>
  getChannel(id: string): Promise<NotificationChannelRecord | null>
  getMemberChannel(userId: string): Promise<NotificationChannelRecord | null>
  saveChannel(record: NotificationChannelRecord): Promise<void>
  deleteChannel(id: string): Promise<void>
  /** Records a delivery's outcome on its channel: the time it was sent, or why it failed. */
  recordChannelResult(id: string, result: { ok: boolean; error: string | null }, now: number): Promise<void>
  /** Deliveries sent since `since`, by channel id. */
  countSentSince(since: number): Promise<Record<string, number>>
  /** The matrix cells that were set; a missing cell takes its default. */
  listRoutes(): Promise<Array<{ event: NotificationEvent; target: string; enabled: boolean }>>
  setRoute(event: NotificationEvent, target: string, enabled: boolean): Promise<void>
  createDelivery(record: NotificationDeliveryRecord): Promise<void>
  /** A delivery with this group key still waiting to go to this channel. */
  findWaitingGroup(channelId: string, groupKey: string): Promise<NotificationDeliveryRecord | null>
  updateDeliveryPayload(id: string, payload: NotificationPayload): Promise<void>
  getDelivery(id: string): Promise<NotificationDeliveryRecord | null>
  /** Takes a pending delivery for sending; false when another worker took it first. */
  claimDelivery(id: string): Promise<boolean>
  finishDelivery(
    id: string,
    patch: Pick<NotificationDeliveryRecord, 'status' | 'attempts' | 'error' | 'sentAt' | 'deliverAfter'>,
  ): Promise<void>
  /** Pending deliveries due before `before`, oldest first. */
  listDueDeliveries(before: number, limit: number): Promise<NotificationDeliveryRecord[]>
  /**
   * Records one health check of a subject (node:<id>, storage:<id>, indexer:<id>): a pass clears
   * it, a failure adds one to its run of failures. Returns the run and whether it was reported.
   */
  recordHealth(subject: string, ok: boolean, now: number): Promise<{ failures: number; alerted: boolean }>
  markHealthAlerted(subject: string): Promise<void>
}

/** Sends one message through a channel. Throws with a readable reason when the channel refuses. */
export interface NotifierGateway {
  send(
    channel: Pick<NotificationChannelRecord, 'kind' | 'config'>,
    message: NotificationMessage,
    envelope: { id: string; event: NotificationEvent | 'test'; payload: NotificationPayload; sentAt: number },
  ): Promise<void>
}

/** Encrypts credentials at rest (with the connector credentials secret) and decrypts them to use. */
export interface SecretSealer {
  seal(value: unknown): Promise<string>
  open(envelope: string): Promise<unknown>
}

/** Sends a delivery in the background, after `delaySeconds`. */
export interface NotificationQueue {
  enqueue(deliveryId: string, delaySeconds?: number): Promise<void>
}

/** A film or series by its TMDB id. */
export interface TmdbTitleRef {
  kind: 'movie' | 'tv'
  tmdbId: number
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
}

export interface BookIdentityRecord {
  mediaKey: string
  workKey: string | null
  doubanAuthorIds: string[] | null
  retryAt: number
  updatedAt: number
}

export interface BookIdentitiesRepo {
  list(keys: string[]): Promise<BookIdentityRecord[]>
  save(record: BookIdentityRecord): Promise<void>
  deleteUnheld(now: number): Promise<void>
}
