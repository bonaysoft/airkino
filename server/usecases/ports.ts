import type { SubtitleCandidateInfo } from '@server/domain/subtitle-search'
import type { SubtitleSourceCredentials, TmdbTitleRef } from '@server/modules/metadata'
import type { CloudAccount, CloudLicense, CloudLinks, CloudRegistrationKey, CloudService } from '@shared/settings'
import type {
  ConnectorAuthChallenge,
  ConnectorAuthMode,
  HostedAttachment,
  HostedQueueReason,
  HostedRefusal,
  ImportListProvider,
  LiveEvent,
  MusicAvailabilityReason,
  MusicDownloadQuality,
  MusicDownloadStatus,
  MusicLibraryRelease,
  MusicLibraryTrack,
  MusicReleaseKind,
  RequestListGroup,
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
  SongAvailability,
  SongAvailabilityRepo,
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

export type {
  NewRequestRow,
  RequestDisplay,
  RequestDownloadRecord,
  RequestFulfilmentPatch,
  RequestRecord,
  RequestsRepo,
} from '@server/modules/requests'
export { REQUEST_LIST_GROUPS } from '@shared/types'
export type { RequestListGroup }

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
    | 'held'
  > {
  release: MusicReleaseInput | null
  addedAt?: string | null
}

export type MusicAvailabilityProviderDetails = Record<string, string | number | boolean | null>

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

/** One title of a fetched list, as the list's site identifies it. */
export type ImportListEntry = ({ type: 'tmdb' } & TmdbTitleRef) | { type: 'letterboxd'; slug: string }

/** Reads public lists from Letterboxd and MDBList (TMDB lists go through the media provider). */
export interface ImportListFetcher {
  fetch(
    provider: Exclude<ImportListProvider, 'tmdb'>,
    externalId: string,
  ): Promise<{ title: string; entries: ImportListEntry[] }>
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

export type {
  BookAnnotationRecord,
  BookAnnotationsRepo,
  BookLibraryBookRecord,
  BookLibraryFileRow,
  BookLibraryRepo,
  BookPlace,
  CatalogEntry,
  CollectionRecord,
  CollectionsRepo,
  FetchedSubtitleOrigin,
  FetchedSubtitleRecord,
  FetchedSubtitlesRepo,
  IndexedTitle,
  InProgressRecord,
  ItemMark,
  ListEntry,
  MarkedWork,
  MarkedWorksFilter,
  MediaFileQuery,
  MediaFileRecord,
  MediaFilesRepo,
  MediaSegment,
  MediaSegmentsGateway,
  MemberStateRepo,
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
  SongInput,
  SongList,
  SongListsRepo,
  SongMatch,
  SongRecord,
  SongsRepo,
  StorageScanFileRecord,
  SubtitleCoverageCounts,
  SubtitleRecord,
  SubtitleSearchState,
  SubtitleSearchTarget,
  SubtitlesRepo,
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
export type {
  ConnectorLoginAttemptRecord,
  ConnectorLoginAttemptsRepo,
  ConnectorRecord,
  ConnectorsRepo,
  DueSubscriptionRecord,
  SubscriptionRecord,
  SubscriptionsRepo,
} from '@server/modules/subscriptions'
