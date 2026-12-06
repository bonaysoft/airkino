import type { TmdbTitleRef } from '@server/modules/metadata'
import type { ImportListProvider, LiveEvent, RequestListGroup } from '@shared/types'

export type {
  AdminDownloadFilter,
  AgentTaskAssignment,
  ConnectedMusicAccount,
  ConnectorAuthContinueInput,
  ConnectorAuthStartInput,
  ConnectorAuthTransition,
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
  DownloadSourceContentGateway,
  DownloadSpec,
  DownloadStatus,
  DownloadsRepo,
  DownloadUploadPartRecord,
  DownloadUploadRecord,
  DownloadUploadsRepo,
  FailureStreak,
  FailureStreaks,
  FulfilmentSearchOutcome,
  HostedUsageRecord,
  HostedUsageRepo,
  ImportedMusicPlaylist,
  ImportedMusicRelease,
  ImportedMusicTrack,
  IndexerCheckInput,
  IndexerChecksRepo,
  IndexerGateway,
  IndexerRecord,
  IndexerSearchInput,
  IndexersRepo,
  MusicAvailabilityInterruption,
  MusicAvailabilityProviderDetails,
  MusicPlatform,
  MusicPlatformAuth,
  MusicPlatformCapability,
  MusicPlatformProfile,
  MusicPlatformSession,
  MusicReleaseInput,
  MusicSourceRecord,
  MusicSourcesRepo,
  MusicTrackAvailabilityCheckResult,
  MusicTrackAvailabilityResult,
  MusicTrackInput,
  NodeProof,
  NodeProofVerifier,
  OwnedDownloadRecord,
  ReleaseSearchesRepo,
  ReleaseSearchRecord,
  ResolvedDownloadSource,
  ResolvedMusicResource,
  SongAvailability,
  SongAvailabilityRepo,
  StreamBuffer,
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
  MusicResourceUnavailableError,
} from '@server/modules/acquisition'
export {
  type Cloud,
  type CloudClaim,
  type CloudRefusal,
  CloudRefusedError,
  type CloudSync,
  CloudUnauthorizedError,
  CloudUnavailableError,
  type HostedTaskRef,
  type HostedTaskState,
  type InstanceKey,
  type Licensing,
} from '@server/modules/platform'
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

/** Who a live event goes to: every signed-in member, or administrators only. */
export type LiveAudience = 'members' | 'admins'

/** Pushes events to the browsers connected to `GET /api/live`. */
export interface LiveEventsGateway {
  /** Sends the event to the audience's open connections; returns how many there were. */
  publish(event: LiveEvent, audience: LiveAudience): Promise<{ listeners: number }>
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
  SubtitleCandidate,
  SubtitleCoverageCounts,
  SubtitleProvider,
  SubtitleQuery,
  SubtitleRecord,
  SubtitleSearchState,
  SubtitleSearchTarget,
  SubtitlesRepo,
  SubtitleTranslationConfig,
  SubtitleTranslator,
  UnidentifiedFilesRepo,
} from '@server/modules/library'
export { SubtitleQuotaError } from '@server/modules/library'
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
