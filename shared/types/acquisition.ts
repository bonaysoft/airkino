import type { DownloadStatus } from '../downloads'
import type { MediaSearchItem } from './metadata'
import type { HostedAttachment, HostedQueueReason } from './platform'
import type { DownloadUploadPartGrant } from './storage'

export type ConnectorCapability = 'library.import' | 'music.playlists.read' | 'music.tracks.download'
export type ConnectorAuthMode = string

/** Whether an instance music source's sign-in still works (Admin › Indexers › Music sources). */
export const MUSIC_SOURCE_STATUSES = ['connected', 'reauth_required', 'error'] as const
export type MusicSourceStatus = (typeof MUSIC_SOURCE_STATUSES)[number]

/**
 * A music service account the administrator signed in once for the whole instance. Its account
 * fetches every song a request, an album or a member's Download takes from that service.
 */
export interface MusicSourceSummary {
  id: string
  platform: string
  externalAccountId: string
  displayName: string
  avatarUrl: string | null
  status: MusicSourceStatus
  enabled: boolean
  /** Lower is searched first. */
  priority: number
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

/** A music service an administrator can sign in as a music source, and how. */
export interface MusicSourcePlatformSummary {
  platform: string
  authModes: ConnectorAuthMode[]
}

export interface MusicSourceHealthCheck {
  status: MusicSourceStatus
  message: string | null
  checkedAt: string
}

export interface ConnectorAuthField {
  name: string
  type: 'text' | 'password'
  required: boolean
}

export type ConnectorAuthChallenge =
  | {
      type: 'qr'
      url: string
      purpose: 'login' | 'verification'
      progress: 'waiting_scan' | 'waiting_confirmation'
      expiresAt: string
    }
  | {
      type: 'form'
      action: string
      fields: ConnectorAuthField[]
      expiresAt: string
    }
  | {
      type: 'redirect'
      url: string
      expiresAt: string
    }
  | {
      /** OAuth device flow (Trakt): enter `userCode` at `url`. */
      type: 'device'
      url: string
      userCode: string
      /** Seconds to wait between checks. */
      interval: number
      expiresAt: string
    }

export type MusicDownloadQuality = 'standard' | 'exhigh' | 'lossless' | 'hires'

export type DownloadSearchTarget = 'music' | 'ebook' | 'audiobook'

export interface IndexerSearchItem {
  id: string
  resourceRef?: string
  resourceRefExpiresAt?: string
  downloadTarget: DownloadSearchTarget | null
  title: string
  fileName: string | null
  indexer: string
  size: number | null
  seeders: number | null
  leechers: number | null
  files: number | null
  protocol: string | null
  publishDate: string | null
  downloadUrl: string | null
  magnetUrl: string | null
  infoUrl: string | null
  infoHash: string | null
  categories: string[]
  categoryIds: number[]
  indexerFlags: string[]
  imdbId: number | null
  tmdbId: number | null
  tvdbId: number | null
}

export interface Torrent {
  id: string
  mediaKey?: string
  expiresAt?: string
  title: string
  size: number | null
  publishDate: string | null
  quality: {
    resolution: '2160p' | '1080p' | '720p' | '480p' | '360p' | 'other'
    source: string
    codec: string | null
    hdr: string | null
    audio: string | null
    tier: 'excellent' | 'good' | 'watchable' | 'poor' | 'unknown'
    warnings: Array<'lowQualitySource' | 'screenerSource'>
  }
  availability: {
    tier: 'high' | 'medium' | 'low' | 'none' | 'unknown'
  }
  links: {
    self: string
  }
  resourceRef?: string
  resourceRefExpiresAt?: string
}

export interface TorrentFull extends Torrent {
  indexer: string
  downloadTarget: DownloadSearchTarget | null
  fileName: string | null
  seeders: number | null
  leechers: number | null
  files: number | null
  sourceType: 'magnet' | 'torrent_url'
  infoUrl: string | null
  categories: string[]
  categoryIds: number[]
  indexerFlags: string[]
  imdbId: number | null
  tmdbId: number | null
  tvdbId: number | null
}

export const INDEXER_KINDS = ['prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease'] as const
export type IndexerKind = (typeof INDEXER_KINDS)[number]
/** A check of an indexer: a health probe, or a search fulfilment ran. */
export const INDEXER_CHECK_KINDS = ['probe', 'search'] as const
export type IndexerCheckKind = (typeof INDEXER_CHECK_KINDS)[number]
export const DEFAULT_KNABEN_ENDPOINT = 'https://api.knaben.org/v1'

/** What an indexer is searched for when a request is fulfilled. */
export const INDEXER_MEDIA_KINDS = ['video', 'music', 'book'] as const
export type IndexerMediaKind = (typeof INDEXER_MEDIA_KINDS)[number]

export interface IndexerSummary {
  id: string
  description: string | null
  kind: IndexerKind
  endpoint: string
  enabled: boolean
  /** @deprecated All indexers are user-configured. Always false. */
  builtIn: boolean
  /** Lower is searched first. */
  priority: number
  mediaKinds: IndexerMediaKind[]
  healthStatus: 'unknown' | 'online' | 'offline'
  healthMessage: string | null
  healthCheckedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface IndexerDetails extends IndexerSummary {
  credentials: Record<string, string>
  options: Record<string, string>
}

export interface IndexerHealth {
  status: 'unknown' | 'online' | 'offline'
  message: string | null
  checkedAt: string | null
}

export interface IndexerInput {
  description?: string
  kind: IndexerKind
  endpoint: string
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
  priority?: number
  mediaKinds?: IndexerMediaKind[]
}

/** One health probe in an indexer's history. */
export interface IndexerCheck {
  checkedAt: string
  ok: boolean
  latencyMs: number
  message: string | null
}

/** An indexer's last day of health probes and its last week of fulfilment searches. */
export interface IndexerActivity {
  indexerId: string
  checks: IndexerCheck[]
  /** Average latency of the successful probes in the history, in milliseconds. */
  averageLatencyMs: number | null
  /** Since when the indexer has been failing, when its latest probes failed. */
  failingSince: string | null
  /** Requests fulfilled with a release from this indexer in the last 7 days. */
  requestsFoundThisWeek: number
  /** Average results per fulfilment search in the last 7 days. */
  averageResults: number | null
}

export interface SaveTarget {
  url: string
}

export const DOWNLOADER_KINDS = ['airkino_agent', 'airkino_cloud'] as const
export type DownloaderKind = (typeof DOWNLOADER_KINDS)[number]
/** The downloader kinds that run on a joined node and speak the downloader task protocol. */
export const NODE_DOWNLOADER_KINDS: readonly DownloaderKind[] = ['airkino_agent', 'airkino_cloud']
/** The downloader kinds an administrator can add; the hosted one comes only from the license. */
export const ADMIN_DOWNLOADER_KINDS = ['airkino_agent'] as const satisfies readonly DownloaderKind[]
/** The one downloader kind the license sync creates and removes; administrators cannot change it. */
export const HOSTED_DOWNLOADER_KIND = 'airkino_cloud' satisfies DownloaderKind
export type DownloadSourceType = 'http' | 'magnet' | 'torrent_url'

export const DOWNLOAD_UPLOAD_STATUSES = ['open', 'completed', 'canceled'] as const
export type DownloadUploadStatus = (typeof DOWNLOAD_UPLOAD_STATUSES)[number]

export interface DownloadUploadSession {
  id: string
  downloadId: string
  storageId: string
  objectKey: string
  fileName: string
  contentType: string | null
  fileIdx: number | null
  totalBytes: number
  partSizeBytes: number
  partCount: number
  status: DownloadUploadStatus
  resultEtag: string | null
  expiresAt: number
  completedAt: number | null
  canceledAt: number | null
  createdAt: number
  updatedAt: number
  parts?: DownloadUploadPartGrant[]
  /** Set for a storage that takes the file as one resumable upload: send the bytes in order to `uploadUrl`. */
  uploadMode?: 'content_range'
  uploadUrl?: string
}

interface LocalDownloadBase {
  id: string
  expiresAt: string
  links: { self: string }
}

export type LocalDownload = LocalDownloadBase &
  ({ kind: 'magnet'; href: string } | { kind: 'file'; href: string; filename: string; mediaType: string })

/** What every user may see of a shared downloader: enough to choose it for a download. */
export interface DownloaderChoice {
  id: string
  description: string | null
  kind: DownloaderKind
  supportedSourceTypes: DownloadSourceType[]
  enabled: boolean
  healthStatus: 'unknown' | 'online' | 'offline'
}

/** The administrator's view of a shared downloader. */
export interface DownloaderSummary extends DownloaderChoice {
  endpoint: string
  healthMessage: string | null
  healthCheckedAt: string | null
  /** The node whose key is bound to this downloader, or null before a node joins. */
  node: DownloaderNode | null
  /**
   * The downloader still accepts a legacy agent token and has no node key: its
   * agent needs an update, which exchanges the token for a node key.
   */
  usesLegacyToken: boolean
  /** For the hosted downloader: the attachment the cloud's hosted-download service holds for it. */
  attachment?: HostedAttachment
  /** What the downloader is doing and has done lately; listed for administrators. */
  activity?: DownloaderActivity
  createdAt: string
  updatedAt: string
}

/** A downloader's work: what runs on it now and what it downloaded in the last 7 days. */
export interface DownloaderActivity {
  /** Downloads on it that started and have not finished. */
  activeCount: number
  /** Downloads waiting for it, or for any node, to start them. */
  unfinishedCount: number
  /** The combined download speed of its running downloads. */
  downloadBps: number
  /** Bytes its downloads fetched that were active in the last 7 days. */
  weekBytes: number
}

/** Why a download on the hosted downloader failed when the license stopped granting it. */
export const ENTITLEMENT_ENDED_ERROR = 'entitlement_ended'

export interface DownloaderNode {
  keyThumbprint: string
  nodeName: string | null
  joinedAt: string
  agentVersion: string | null
  /** The node's `GOOS/GOARCH`, such as `linux/amd64`, when it reported one. */
  platform: string | null
  /** When the node was last heard from, as its session opened or closed. */
  lastSeenAt: string | null
}

/** A one-time code a node joins a downloader with; `<instanceUrl>#<joinCode>` is the join token. */
export interface DownloaderJoinCode {
  joinCode: string
  instanceUrl: string
  expiresAt: string
}

/** An Ed25519 public key as a JWK. */
export interface NodePublicKey {
  kty: 'OKP'
  crv: 'Ed25519'
  x: string
}

interface DownloaderJoinNode {
  nodePublicKey: NodePublicKey
  nodeName?: string
  agentVersion?: string
  platform?: string
}

/**
 * A node joins with a join code, or, to migrate an agent set up before node
 * keys, with its downloader id and agent token (ADR 0007).
 */
export type DownloaderJoinInput =
  | (DownloaderJoinNode & { joinCode: string })
  | (DownloaderJoinNode & { downloaderId: string; agentToken: string })

export interface DownloaderJoinResult {
  downloaderId: string
  sessionUrl: string
  nodeKeyThumbprint: string
}

export interface DownloaderDetails extends DownloaderSummary {
  configuredCredentials: string[]
  options: Record<string, string>
}

export interface DownloaderHealth {
  status: 'unknown' | 'online' | 'offline'
  message: string | null
  checkedAt: string | null
}

export interface DownloaderInput {
  description?: string
  kind: DownloaderKind
  endpoint: string
  credentials: Record<string, string>
  options: Record<string, string>
  enabled: boolean
}

export type DownloadTaskStatus = DownloadStatus

export interface DownloadTaskSummary {
  id: string
  downloaderId: string
  downloaderName: string
  downloaderKind: DownloaderKind
  sourceType: 'http' | 'magnet' | 'torrent_url'
  sourceUri: string
  name: string
  targetFolder: string
  category: string | null
  tags: string[]
  status: DownloadTaskStatus
  stage?: 'downloading' | 'uploading' | null
  downloadedBytes: number
  storageUploadedBytes: number
  totalBytes: number | null
  downloadBps: number
  storageUploadBps: number
  errorMessage: string | null
  outputObjectId?: string | null
}

export interface DownloadTaskPage {
  items: DownloadTaskSummary[]
  total: number
  page: number
  pageSize: number
}

export interface DownloadSummary extends Omit<DownloadTaskSummary, 'sourceUri' | 'downloaderKind'> {
  media?: MediaSearchItem
  downloaderKind: DownloaderKind | null
  /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
  queueReason?: HostedQueueReason
  /** Whether it can be paused now (it runs on its node) or resumed (it is paused). */
  managementSupported: boolean
  monitoringSupported: boolean
  submissionRecoverySupported: boolean
  pollingRequired: boolean
  resourceKey: string
  resourceKind: 'search_result' | 'music_track'
}

/** A video file of a download that a player can open, while it downloads or once it is archived. */
export interface DownloadFile {
  fileIdx: number
  path: string
  sizeBytes: number
  links: { stream: string }
}

export interface DownloadPage {
  items: DownloadSummary[]
  total: number
  page: number
  pageSize: number
}

export interface CreateDownloadInput {
  downloaderId: string
  uri: string
  sourceType: DownloadSourceType
  title?: string
  category?: string
  targetSubdirectory?: string
  tags?: string[]
}

export interface CreateDownloadResult {
  downloaderId: string
  status: 'queued' | 'submitted'
  downloadRecordId?: string
}

/**
 * Where a film, series, season or episode stands for the person asking, most advanced first:
 * `available` (files are in the drive), `downloading` (a download that will bring it is in
 * flight), `requested` (the person's own request is open), `none`.
 */
export const AVAILABILITY_STATES = ['available', 'downloading', 'requested', 'none'] as const
export type AvailabilityState = (typeof AVAILABILITY_STATES)[number]

/** A download as Admin › Downloads › Tasks lists it: any user's, with who asked for it. */
export interface AdminDownloadTask {
  id: string
  status: DownloadTaskStatus
  stage: 'downloading' | 'uploading' | null
  /** The release name. */
  name: string
  resourceKind: 'release' | 'music_track'
  resourceKey: string
  downloaderId: string
  downloaderName: string
  /** Who asked for it: the request's requester, or else the user who started it. */
  requester: { id: string; name: string }
  /** The request it fulfils, with what was requested and where its release came from. */
  request: {
    id: string
    title: string
    year: string | null
    imageUrl: string | null
    seasonNumber: number | null
    /** The indexer the release was found on, by name. */
    indexer: string | null
    /** The release's grade, such as `1080p WEB-DL`. */
    grade: string | null
  } | null
  /**
   * The film or series it downloads, for its poster and name: what its request asked for, or
   * else the title it was started for (a Stremio stream, say). Null for a download of no title.
   */
  media: { title: string; year: string | null; imageUrl: string | null; seasonNumber: number | null } | null
  infoHash: string | null
  totalBytes: number | null
  downloadedBytes: number
  storageUploadedBytes: number
  downloadBps: number
  storageUploadBps: number
  /** Whether a pause can stop it now: it runs on its node. A paused one is resumed instead. */
  pausable: boolean
  error: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

/**
 * How Admin › Downloads › Tasks groups a download's status: running on a node, waiting to
 * start, done, or stopped without finishing (download-task-groups.ts).
 */
export type DownloadTaskGroup = 'active' | 'queued' | 'completed' | 'failed'

export interface AdminDownloadTaskPage {
  items: AdminDownloadTask[]
  total: number
  page: number
  pageSize: number
  /** How many downloads each group holds under the same node and requester filters. */
  counts: Record<'all' | DownloadTaskGroup, number>
}

/** One task with what its node reported of the torrent and where it is stored. */
export interface AdminDownloadTaskDetails extends AdminDownloadTask {
  storage: { id: string; name: string } | null
  /** The folder on the storage it is written to, once Airkino chose it. */
  destination: string | null
  /** The torrent's pieces, while its node reports them. */
  pieces: { count: number; length: number } | null
  /** Its files: the torrent's while it runs, the stored ones once archived. */
  files: Array<{ path: string; sizeBytes: number }>
  /** The title the web player streams while it downloads; null when it cannot stream or matches none. */
  watch: AdminDownloadTaskWatch | null
}

/** A web player page: a film, or one episode of a series. */
export type AdminDownloadTaskWatch =
  | { kind: 'movie'; tmdbId: number }
  | { kind: 'episode'; tmdbId: number; seasonNumber: number; episodeNumber: number }
