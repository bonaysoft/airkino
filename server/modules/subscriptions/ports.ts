// What the subscriptions module keeps (ADR 0024): a member's standing instructions over sources of
// works, the works each has handled, and the connected accounts and playlists they read.
import type { TmdbTitleRef } from '@server/modules/metadata'
import type { ConnectorAuthChallenge } from '@shared/types/acquisition'
import type {
  AuthorFollowFormat,
  ConnectorKind,
  ConnectorLoginPurpose,
  ConnectorLoginStatus,
  ConnectorPlaylist,
  ConnectorStatus,
  ConnectorSyncResult,
  ImportListFrequency,
  ImportListProvider,
  SubscriptionAction,
  SubscriptionCheckResult,
  SubscriptionItemState,
  SubscriptionScope,
  SubscriptionSource,
} from '@shared/types/subscriptions'

/** A member's subscription to a source of works. */
export interface SubscriptionRecord {
  id: string
  userId: string
  source: SubscriptionSource
  /**
   * The source by its key: a followed artist's, author's or series' media key, a list's
   * `<provider>:<id>`, a playlist's `<service>:<id>`, a connected account's kind.
   */
  sourceKey: string
  /** The followed artist, author or series, as the catalog shows it. */
  itemId: string | null
  /** A synced playlist's or a connected account's connector. */
  connectorId: string | null
  /** A synced playlist's list of the member's, whose entries are its songs. */
  listId: string | null
  action: SubscriptionAction
  scope: SubscriptionScope | null
  bookFormats: AuthorFollowFormat | null
  /** An outside list's name as last read, and its address. */
  title: string | null
  url: string | null
  frequency: ImportListFrequency | null
  newCount: number
  lastResult: SubscriptionCheckResult | null
  lastError: string | null
  nextCheckAt: number | null
  checkedAt: number | null
  createdAt: number
  updatedAt: number
}

/** A subscription due for its check, with whether its member is an administrator (no approval, no quota). */
export interface DueSubscriptionRecord extends SubscriptionRecord {
  memberIsAdmin: boolean
}

/** A work a subscription has handled. */
export interface SubscriptionItemRecord {
  itemId: string
  state: SubscriptionItemState
  /** When the subscription first saw the work. */
  firstSeenAt: number
}

export type SubscriptionPatch = Partial<
  Pick<
    SubscriptionRecord,
    | 'action'
    | 'scope'
    | 'bookFormats'
    | 'itemId'
    | 'title'
    | 'frequency'
    | 'listId'
    | 'nextCheckAt'
    | 'lastResult'
    | 'lastError'
    | 'checkedAt'
  >
>

export interface SubscriptionsRepo {
  /** The member's subscriptions from these sources (every one when none): live ones first, newest first. */
  listForUser(userId: string, sources?: readonly SubscriptionSource[]): Promise<SubscriptionRecord[]>
  get(id: string): Promise<SubscriptionRecord | null>
  /** The member's subscription to one source. */
  find(userId: string, source: SubscriptionSource, sourceKey: string): Promise<SubscriptionRecord | null>
  /** Live subscriptions from one source across members, oldest first. */
  listLive(source: SubscriptionSource, limit: number): Promise<SubscriptionRecord[]>
  /** The subscription a member's list syncs, a synced playlist's. */
  findByList(listId: string): Promise<SubscriptionRecord | null>
  /** The subscriptions a connector reads: its playlists, or its account's lists. */
  listForConnector(connectorId: string): Promise<SubscriptionRecord[]>
  /**
   * Of these works, those a live subscription keeps: its followed subject, or a work it handled,
   * itself or a part of it (a followed series' season). The sweep of unneeded items leaves them.
   */
  keptItems(itemIds: readonly string[]): Promise<Set<string>>
  /**
   * Adds the subscription. Subscribing again to a source already subscribed to changes its
   * settings; one that had ended starts again with nothing new and nothing handled. Returns it as stored.
   */
  subscribe(record: SubscriptionRecord): Promise<SubscriptionRecord>
  /** Adds the subscription; null when the member already has one to the source. */
  create(record: SubscriptionRecord): Promise<SubscriptionRecord | null>
  update(id: string, patch: SubscriptionPatch, now: number): Promise<SubscriptionRecord | null>
  /** Removes it, with what it handled; returns it as it was. */
  remove(id: string): Promise<SubscriptionRecord | null>
  /** The member looked: nothing is new to them any more. */
  markSeen(id: string): Promise<void>
  /** Live subscriptions from these sources whose next check is due, longest waiting first. */
  listDue(now: number, limit: number, sources: readonly SubscriptionSource[]): Promise<DueSubscriptionRecord[]>
  /** Records a check: how many works are new to the member, what it found, and when it is read next. */
  recordCheck(
    id: string,
    check: {
      added: number
      checkedAt: number | null
      nextCheckAt: number | null
      result?: SubscriptionCheckResult | null
      error?: string | null
    },
  ): Promise<void>
  /** The works the subscription has handled, by item. */
  items(subscriptionId: string): Promise<Map<string, SubscriptionItemRecord>>
  /** Records what the subscription did with these works; a work handled before keeps when it was first seen. */
  recordItems(
    subscriptionId: string,
    items: ReadonlyArray<{ itemId: string; state: SubscriptionItemState }>,
    now: number,
  ): Promise<void>
  /** Forgets the works it handled that are not among these, so one that comes back is new again. */
  forgetItemsExcept(subscriptionId: string, itemIds: readonly string[]): Promise<void>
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
  /** A music connector's playlists on its service, as the last sync read them. */
  playlists: ConnectorPlaylist[]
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
      'id' | 'userId' | 'kind' | 'lastSyncedAt' | 'lastError' | 'lastResult' | 'playlists' | 'createdAt' | 'updatedAt'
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
  /** Records the playlists a music connector's service lists now. */
  setPlaylists(id: string, playlists: readonly ConnectorPlaylist[]): Promise<void>
}

export interface ConnectorLoginAttemptRecord {
  id: string
  userId: string
  kind: string
  purpose: ConnectorLoginPurpose
  method: string
  stateEncrypted: string | null
  challenge: ConnectorAuthChallenge | null
  status: ConnectorLoginStatus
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

/** What the subscriptions module gives the rest of the server. */
export interface Subscriptions {
  subscriptionsRepo: SubscriptionsRepo
  connectorsRepo: ConnectorsRepo
  connectorLoginAttemptsRepo: ConnectorLoginAttemptsRepo
}
