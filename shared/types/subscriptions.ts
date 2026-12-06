import type { ConnectorAuthChallenge, ConnectorAuthMode, ConnectorCapability, MusicSourceSummary } from './acquisition'

export type ConnectorKind = string
/** Whether a member's connected account still works. */
export const CONNECTOR_STATUSES = ['connected', 'reauth_required', 'error'] as const
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number]

/**
 * What a sign-in attempt signs in. Only an administrator's music source signs in now: members link
 * a public profile instead, and their earlier sign-in attempts were dropped.
 */
export const CONNECTOR_LOGIN_PURPOSES = ['connector', 'music_source'] as const
export type ConnectorLoginPurpose = (typeof CONNECTOR_LOGIN_PURPOSES)[number]

export interface MusicSourceSignIn {
  attempt: ConnectorLoginAttempt
  source: MusicSourceSummary | null
}

/**
 * A public profile on a music service. A member links theirs in Settings › Imports, with no
 * sign-in, and its public playlists sync.
 */
export interface MusicProfileSummary {
  platform: string
  profileId: string
  displayName: string
  avatarUrl: string | null
}

/** Links a member's public profile on a music service, such as `{ kind: 'netease', profileId: '32953014' }`. */
export interface MusicProfileConnectorInput {
  kind: string
  profileId: string
}

export interface DoubanConnectorInput {
  profileId: string
  enabled: boolean
  requestPolicy?: ImportPolicy
}

export interface LibraryImportSyncResult {
  capability: 'library.import'
  scanned: number
  imported: number
  saved: number
  watched: number
  unmatched: number
  /** Films AirMeta is still matching; the account is read again within the hour. */
  pending: number
  /** Requests started for new titles under the source's `request` policy (absent on older results). */
  requested?: number
}

/**
 * What an import source does with a title newly added to it (settings.html › Imports): only
 * save it, or save it and request it too. Watched titles are never requested.
 */
export const IMPORT_POLICIES = ['save', 'request'] as const
export type ImportPolicy = (typeof IMPORT_POLICIES)[number]

export interface MusicPlaylistSyncResult {
  capability: 'music.playlists.read'
  playlists: number
  selectedPlaylists: number
  tracks: number
}

export type ConnectorSyncResult = LibraryImportSyncResult | MusicPlaylistSyncResult

export type ConnectorSyncJobStatus = 'queued' | 'running' | 'completed' | 'failed'

export interface ConnectorSyncJobSummary {
  id: string
  connectorId: string
  status: ConnectorSyncJobStatus
  result: ConnectorSyncResult | null
  error: string | null
  createdAt: string
  startedAt: string | null
  completedAt: string | null
}

/** A playlist a member's music connector offers, as its service listed it at the last sync. */
export interface ConnectorPlaylist {
  /** Its id in Airkino, kept while the service lists it; a member chooses it by this. */
  id: string
  externalId: string
  title: string
  description: string | null
  coverUrl: string | null
  ownerName: string | null
  trackCount: number
  /** Epoch ms. */
  remoteUpdatedAt: number | null
}

export interface ConnectorSummary {
  id: string
  kind: ConnectorKind
  displayName: string
  avatarUrl: string | null
  externalAccountId: string
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
  status: ConnectorStatus
  enabled: boolean
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ConnectorSyncResult | null
  /** Film and series importers only (Douban, Trakt): what happens to newly added titles. */
  requestPolicy: ImportPolicy | null
  /** Film and series importers only: how many titles they keep saved and watched. */
  imported: { saved: number; watched: number } | null
  createdAt: string
  updatedAt: string
}

/** Where a sign-in attempt stands: waiting for the member, signed in, or given up. */
export const CONNECTOR_LOGIN_STATUSES = ['pending', 'connected', 'expired'] as const
export type ConnectorLoginStatus = (typeof CONNECTOR_LOGIN_STATUSES)[number]

export interface ConnectorLoginAttempt {
  id: string
  kind: ConnectorKind
  method: ConnectorAuthMode
  status: ConnectorLoginStatus
  challenge: ConnectorAuthChallenge | null
  expiresAt: string
}

export interface ConnectorProviderSummary {
  kind: ConnectorKind
  authModes: ConnectorAuthMode[]
  capabilities: ConnectorCapability[]
}

/** A synced playlist's automatic requests: whether its matched songs are requested as the member. */
export interface MusicAutomaticRequests {
  enabled: boolean
  /** When the playlist's songs were last checked for requests. */
  checkedAt: string | null
}

export interface MusicAutomaticRequestsResult {
  automaticRequests: MusicAutomaticRequests
  /** Songs requested now. */
  requested: number
  /** Songs not matched to MusicBrainz, which are not requested. */
  unmatched: number
}
/**
 * What a member can follow for new works (ADR 0022): an artist's albums, an author's books, a
 * series' seasons.
 */
export const SUBSCRIPTION_SUBJECTS = ['artist', 'author', 'series'] as const
export type SubscriptionSubject = (typeof SUBSCRIPTION_SUBJECTS)[number]
/** A follow tells the member of new works (`notify`), or requests them as the member (`auto`). */
export const SUBSCRIPTION_MODES = ['notify', 'auto'] as const
export type SubscriptionMode = (typeof SUBSCRIPTION_MODES)[number]
/** Which works an automatic artist or author follow requests: those out from the day of the follow, or every one. */
export const SUBSCRIPTION_SCOPES = ['new', 'all'] as const
export type SubscriptionScope = (typeof SUBSCRIPTION_SCOPES)[number]
/**
 * Where a subscription reads its works from (ADR 0024): a followed artist, author or series, an
 * outside list, a synced playlist, or a connected account's own lists (Douban, Trakt).
 */
export const SUBSCRIPTION_SOURCES = ['artist', 'author', 'series', 'list', 'playlist', 'account'] as const
export type SubscriptionSource = (typeof SUBSCRIPTION_SOURCES)[number]
/**
 * What a subscription does with a work new to it: marks it on the member's list as its source does
 * (`mark`), tells the member of it (`notify`), or also requests it as the member (`request`).
 */
export const SUBSCRIPTION_ACTIONS = ['mark', 'notify', 'request'] as const
export type SubscriptionAction = (typeof SUBSCRIPTION_ACTIONS)[number]
/**
 * What a subscription did with a work: handled with nothing left to do (`seen`), marked watched,
 * requested, passed over as held or asked for already (`skipped`), or chosen for a request the
 * weekly quota held back, asked again at the next check (`waiting`).
 */
export const SUBSCRIPTION_ITEM_STATES = ['seen', 'watched', 'requested', 'skipped', 'waiting'] as const
export type SubscriptionItemState = (typeof SUBSCRIPTION_ITEM_STATES)[number]
/** What a subscription's last check found. */
export interface SubscriptionCheckResult {
  /** Works the source listed. */
  scanned: number
  /** Works new to the subscription. */
  added: number
  saved: number
  watched: number
  requested: number
  /** Entries no work could be found for. */
  unmatched: number
  /** Films AirMeta is still matching, or could not be asked about; checked again within the hour. */
  pending: number
  /** Works the library holds, of those listed. */
  held: number
}

/** Which formats an author follow gets each of their books in. */
export const AUTHOR_FOLLOW_FORMATS = ['ebook', 'audiobook', 'both'] as const
export type AuthorFollowFormat = (typeof AUTHOR_FOLLOW_FORMATS)[number]

/** A member's follow of an artist, an author or a series. */
export interface Subscription {
  id: string
  subject: SubscriptionSubject
  /** The followed artist's, author's or series' media key. */
  subjectKey: string
  mode: SubscriptionMode
  /** An automatic artist or author follow: which works it requests. */
  scope: SubscriptionScope | null
  /** An author follow: the formats each book is got in. */
  bookFormats: AuthorFollowFormat | null
  title: string
  subtitle: string | null
  imageUrl: string | null
  /** New works since the member last looked. */
  newCount: number
  createdAt: string
}

/** Following, or changing a follow. Unset fields keep their value, or take the default on a new follow. */
export interface SubscriptionInput {
  mode?: SubscriptionMode
  scope?: SubscriptionScope
  bookFormats?: AuthorFollowFormat
}

/** Trakt's device sign-in: the member enters `userCode` at `verificationUrl`, and the page checks back. */
export interface TraktDeviceLogin {
  id: string
  status: 'pending' | 'connected' | 'expired' | 'denied'
  userCode: string
  verificationUrl: string
  /** Seconds to wait between checks. */
  interval: number
  expiresAt: string
  connector: ConnectorSummary | null
}

/** Public list sites a list link can come from (settings.html › Imports › List links). */
export const IMPORT_LIST_PROVIDERS = ['letterboxd', 'tmdb', 'mdblist'] as const
export type ImportListProvider = (typeof IMPORT_LIST_PROVIDERS)[number]

export const IMPORT_LIST_FREQUENCIES = ['daily', 'weekly'] as const
export type ImportListFrequency = (typeof IMPORT_LIST_FREQUENCIES)[number]

/** What one list sync did. */
export interface ImportListSyncResult {
  /** Titles on the list. */
  scanned: number
  /** Titles new to Airkino's copy of the list, saved to the member's library. */
  added: number
  requested: number
  /** Titles no film or series could be found for. */
  unmatched: number
  /** Films AirMeta is still matching; the list is synced again within the hour. */
  pending: number
}

/** A public list a member follows; its titles are saved, and new ones handled by `policy`. */
export interface ImportListSummary {
  id: string
  provider: ImportListProvider
  url: string
  title: string
  frequency: ImportListFrequency
  policy: ImportPolicy
  /** Titles on the list at the last sync. */
  itemCount: number
  /** Of those, how many the library holds. */
  inLibraryCount: number
  lastSyncedAt: string | null
  lastError: string | null
  lastResult: ImportListSyncResult | null
  createdAt: string
  updatedAt: string
}

export interface ImportListInput {
  url: string
  frequency: ImportListFrequency
  policy: ImportPolicy
}
