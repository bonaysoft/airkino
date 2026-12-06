import type { MediaSchedule } from '@server/domain/calendar'
import type { ImportedItemState, ImportedStatus, ImportRequestState } from '@server/domain/imports'
import type { SubtitleCandidateInfo } from '@server/domain/subtitle-search'
import type { SubtitleSourceCredentials, TmdbTitleRef } from '@server/modules/metadata'
import type { RejectionSummary } from '@shared/fulfilment-rules'
import type { CloudAccount, CloudLicense, CloudLinks, CloudRegistrationKey, CloudService } from '@shared/settings'
import type {
  AuthorFollowFormat,
  BookFormat,
  ConnectorAuthChallenge,
  ConnectorAuthMode,
  ConnectorKind,
  ConnectorLoginPurpose,
  ConnectorStatus,
  ConnectorSyncResult,
  HostedAttachment,
  HostedQueueReason,
  HostedRefusal,
  ImportListFrequency,
  ImportListProvider,
  ImportListSyncResult,
  ImportPolicy,
  LibraryKind,
  LibraryPageInput,
  LiveEvent,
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
  ReadingCard,
  RequestDownload,
  RequestFulfilmentState,
  RequestListGroup,
  RequestStatus,
  SubscriptionMode,
  SubscriptionScope,
  SubscriptionSubject,
  SubtitleSourceId,
} from '@shared/types'

export type {
  AdminDownloadFilter,
  AgentTaskAssignment,
  ConnectorConfig,
  ConnectorHealthPatch,
  ConnectorHealthStatus,
  DownloaderActivityRecord,
  DownloaderGateway,
  DownloaderHubGateway,
  DownloaderHubStatus,
  DownloaderNodePresence,
  DownloaderNodeRecord,
  DownloaderRecord,
  DownloadersRepo,
  DownloadReconciliationQueue,
  DownloadRecord,
  DownloadSpec,
  DownloadStatus,
  DownloadsRepo,
  DownloadUploadPartRecord,
  DownloadUploadRecord,
  DownloadUploadsRepo,
  FailureStreak,
  FailureStreaks,
  HostedUsageRecord,
  HostedUsageRepo,
  IndexerCheckInput,
  IndexerChecksRepo,
  IndexerGateway,
  IndexerRecord,
  IndexerSearchInput,
  IndexersRepo,
  MusicSourceRecord,
  MusicSourcesRepo,
  NodeProof,
  NodeProofVerifier,
  OwnedDownloadRecord,
  ReleaseSearchesRepo,
  ReleaseSearchRecord,
  ResolvedDownloadSource,
  StreamPieceWait,
  StreamPieceWaitResult,
} from '@server/modules/acquisition'
/** A snapshot of the requested item, for display only. */
// Moved to the acquisition module (ADR 0024); re-exported while the use cases that read them
// still live outside it.
export {
  DownloadSubmissionRejectedError,
  DownloadSubmissionUnknownError,
  IndexerNotConfiguredError,
  IndexerSearchError,
  InvalidNodeProofError,
} from '@server/modules/acquisition'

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

/** Who a live event goes to: every signed-in member, or administrators only. */
export type LiveAudience = 'members' | 'admins'

/** Pushes events to the browsers connected to `GET /api/live`. */
export interface LiveEventsGateway {
  /** Sends the event to the audience's open connections; returns how many there were. */
  publish(event: LiveEvent, audience: LiveAudience): Promise<{ listeners: number }>
}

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

// ─── Play state (the built-in Jellyfin server's, shared with every Jellyfin client) ───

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

export interface BookProgressRepo {
  listProgress(userId: string, bookKey?: string): Promise<BookProgressRecord[]>
  putProgress(record: BookProgressRecord): Promise<void>
}

export type {
  BookAnnotationRecord,
  BookAnnotationsRepo,
  BookLibraryBookRecord,
  BookLibraryFileRow,
  BookLibraryRepo,
  CatalogEntry,
  CollectionRecord,
  CollectionsRepo,
  FetchedSubtitleOrigin,
  FetchedSubtitleRecord,
  FetchedSubtitlesRepo,
  IndexedTitle,
  InProgressRecord,
  MediaFileQuery,
  MediaFileRecord,
  MediaFilesRepo,
  MediaSegment,
  MediaSegmentsGateway,
  MusicLibraryAlbumRecord,
  MusicLibraryRepo,
  MusicLibraryTrackRow,
  PlayCatalogEpisode,
  PlayCatalogItem,
  PlaylistEntryRecord,
  PlaylistRecord,
  PlaylistsRepo,
  PlayStateRecord,
  PlayStateRepo,
  PlayTitle,
  StorageScanFileRecord,
  SubtitleCoverageCounts,
  SubtitleRecord,
  SubtitleSearchState,
  SubtitleSearchTarget,
  SubtitlesRepo,
  TitlePlayMarks,
  UnidentifiedFilesRepo,
} from '@server/modules/library'
export type {
  CreateMultipartUploadInput,
  CreateMultipartUploadResult,
  CreateStorageRecordInput,
  PresignUploadPartInput,
  StorageConfig,
  StorageGateway,
  StorageHealthPatch,
  StorageOptions,
  StorageRecord,
  StorageSession,
  StoragesRepo,
  StoredFile,
  StoredFileAccess,
  StoredFileAccessCache,
  StoredFilePage,
  StoredFileProxy,
  StoredFileRequest,
  UpdateStorageRecordInput,
  ZpanOAuth,
  ZpanOAuthClient,
  ZpanTokens,
} from '@server/modules/storage'
export { ZpanGrantError, ZpanOAuthError } from '@server/modules/storage'
