import type { MediaSchedule } from '@server/domain/calendar'
import { BACKGROUND_TASK_FAILURES, BACKGROUND_TASK_STATUSES, BACKGROUND_TASK_TRIGGERS } from '@shared/background-tasks'
import { MUSIC_CHART_IDS } from '@shared/music-charts'
import type { ReadingCard } from '@shared/types'
import {
  ARTIST_FOLLOW_SCOPES,
  AUTHOR_FOLLOW_FORMATS,
  BOOK_ANNOTATION_COLORS,
  BOOK_FORMATS,
  CONNECTOR_LOGIN_PURPOSES,
  DOWNLOAD_UPLOAD_STATUSES,
  DOWNLOADER_KINDS,
  HEALTH_STATUSES,
  HOSTED_ATTACHMENT_STATUSES,
  HOSTED_QUEUE_REASONS,
  IMPORT_LIST_FREQUENCIES,
  IMPORT_LIST_PROVIDERS,
  IMPORT_POLICIES,
  INDEXER_KINDS,
  MEDIA_FILE_MEDIA_TYPES,
  METADATA_ADDON_IDS,
  type MediaSearchItem,
  type MemberNotificationEvent,
  MUSIC_ARTWORK_STATUSES,
  MUSIC_SOURCE_STATUSES,
  type MusicArtistDetails,
  type MusicChartItem,
  NOTIFICATION_CHANNEL_KINDS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_LANGUAGES,
  type NotificationChannelConfig,
  PLAYER_KINDS,
  REQUEST_FULFILMENT_STATES,
  REQUEST_STATUSES,
  STORAGE_KINDS,
  STORAGE_SCAN_COLLECTION_TYPES,
  STORAGE_SCAN_FILE_STATUSES,
  STORAGE_SCAN_STATUSES,
} from '@shared/types'
import { sql } from 'drizzle-orm'
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

export const user = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email'),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    image: text('image'),
    role: text('role').default('user'),
    /** Better Auth's admin plugin calls this `banned`. */
    disabled: integer('disabled', { mode: 'boolean' }).notNull().default(false),
    banReason: text('ban_reason'),
    banExpires: integer('ban_expires', { mode: 'timestamp_ms' }),
    /** Set when an administrator chose the password; cleared when the member picks their own. */
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    /** The interface language the user chose (Settings › Account); null follows the browser. */
    interfaceLanguage: text('interface_language', { enum: ['zh-CN', 'en-US'] }),
    /** Set when an administrator removed the member: they cannot sign in, and their data is deleted 30 days later. */
    removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
    /** The external identity of an ADR 0001 era account; kept, unread, since ADR 0013. */
    issuer: text('issuer'),
    subject: text('subject'),
    identityBoundAt: text('identity_bound_at'),
    createdAt: integer('created_at', { mode: 'timestamp' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull(),
  },
  (table) => [
    uniqueIndex('users_issuer_subject_idx').on(table.issuer, table.subject),
    uniqueIndex('users_email_idx').on(table.email),
  ],
)

export const session = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    impersonatedBy: text('impersonated_by'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('sessions_user_idx').on(table.userId)],
)

export const account = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('accounts_user_idx').on(table.userId)],
)

export const verification = sqliteTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('verifications_identifier_idx').on(table.identifier)],
)

export const passkey = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    aaguid: text('aaguid'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  },
  (table) => [index('passkeys_user_idx').on(table.userId), index('passkeys_credential_idx').on(table.credentialID)],
)

/** Consecutive failed password sign-ins per email; five in a row lock that email for five minutes. */
export const signInLockouts = sqliteTable('sign_in_lockouts', {
  email: text('email').primaryKey(),
  failures: integer('failures').notNull(),
  lockedUntil: integer('locked_until', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const dpopReplays = sqliteTable(
  'dpop_replays',
  {
    issuer: text('issuer').notNull(),
    proofJti: text('proof_jti').notNull(),
    keyThumbprint: text('key_thumbprint').notNull(),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('dpop_replays_issuer_jti_key_idx').on(table.issuer, table.proofJti, table.keyThumbprint)],
)

export const downloads = sqliteTable(
  'downloads',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    resourceRef: text('resource_ref').notNull(),
    resourceKind: text('resource_kind', { enum: ['release', 'music_track'] }).notNull(),
    resourceKey: text('resource_key').notNull(),
    downloaderId: text('downloader_id')
      .notNull()
      .references(() => downloaders.id, { onDelete: 'restrict' }),
    storageId: text('storage_id').references(() => storages.id, { onDelete: 'restrict' }),
    infoHash: text('info_hash'),
    specJson: text('spec_json').notNull(),
    status: text('status', {
      enum: [
        'queued',
        'resolving',
        'waitingSource',
        'submitting',
        'submissionUnknown',
        'submitted',
        'running',
        'pausing',
        'paused',
        'resuming',
        'canceling',
        'completed',
        'failed',
        'canceled',
      ],
    }).notNull(),
    stage: text('stage', { enum: ['downloading', 'uploading'] }),
    externalTaskId: text('external_task_id'),
    downstreamStatus: text('downstream_status'),
    downstreamRevision: text('downstream_revision'),
    downloadedBytes: integer('downloaded_bytes').notNull().default(0),
    storageUploadedBytes: integer('storage_uploaded_bytes').notNull().default(0),
    totalBytes: integer('total_bytes'),
    downloadBps: integer('download_bps').notNull().default(0),
    storageUploadBps: integer('storage_upload_bps').notNull().default(0),
    resultObjectId: text('result_object_id'),
    resultName: text('result_name'),
    resultTargetFolder: text('result_target_folder'),
    error: text('error'),
    suspensionCreatedAt: text('suspension_created_at'),
    cancellationCreatedAt: text('cancellation_created_at'),
    legacyDownloadRecordId: text('legacy_download_record_id'),
    /** The node that claimed the download and runs it; null until one does (ADR 0014). */
    downloaderNodeId: text('downloader_node_id').references(() => downloaderNodes.id, { onDelete: 'set null' }),
    /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
    queueReason: text('queue_reason', { enum: HOSTED_QUEUE_REASONS }),
    /** Started without naming a downloader, so the routing order chose it and may move it (ADR 0014). */
    autoRouted: integer('auto_routed', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    completedAt: text('completed_at'),
  },
  (table) => [
    uniqueIndex('downloads_user_idempotency_idx').on(table.userId, table.idempotencyKey),
    index('downloads_user_created_idx').on(table.userId, table.createdAt),
    index('downloads_status_updated_idx').on(table.status, table.updatedAt),
    // Serves finding the downloads a hosted node ran when its session closes.
    index('downloads_downloader_node_idx').on(table.downloaderNodeId).where(sql`${table.downloaderNodeId} IS NOT NULL`),
  ],
)

export const downloaders = sqliteTable(
  'downloaders',
  {
    id: text('id').primaryKey(),
    description: text('description'),
    kind: text('kind', { enum: DOWNLOADER_KINDS }).notNull(),
    endpoint: text('endpoint').notNull(),
    credentialsJson: text('credentials_json').notNull().default('{}'),
    optionsJson: text('options_json').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    healthStatus: text('health_status', { enum: ['unknown', 'online', 'offline'] })
      .notNull()
      .default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: text('health_checked_at'),
    /** The hosted downloader's attachment at the cloud's hosted-download service. */
    attachmentId: text('attachment_id'),
    attachmentStatus: text('attachment_status', { enum: HOSTED_ATTACHMENT_STATUSES }),
    attachmentError: text('attachment_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    // An instance has at most one hosted downloader; the license sync creates it once.
    uniqueIndex('downloaders_hosted_kind_idx').on(table.kind).where(sql`${table.kind} = 'airkino_cloud'`),
  ],
)

/**
 * This instance's registration with the cloud: its Ed25519 key, the instance id
 * The cloud registered that key as, and what the last sync returned: the account
 * the instance belongs to, the cloud services that account may use, and the
 * license (ADR 0011). The oldest live row is the registration.
 */
export const instanceRegistrations = sqliteTable('instance_registrations', {
  id: text('id').primaryKey(),
  keyThumbprint: text('key_thumbprint').notNull(),
  /** The private JWK, encrypted with the connector credentials secret. */
  privateKeyEncrypted: text('private_key_encrypted').notNull(),
  instanceId: text('instance_id'),
  /** The license, with its certificate, as the last sync returned it; null without one. */
  licenseJson: text('license_json'),
  /** The account `{ id, name }` the instance belongs to; null while it is not connected. */
  accountJson: text('account_json'),
  /** The cloud services `[{ key, endpoint, limits }]` the account may use; null before the first sync. */
  servicesJson: text('services_json'),
  /** The cloud's pages `{ manage, editions, services }` for this instance; null before a sync sends them. */
  linksJson: text('links_json'),
  /** Why the cloud last refused the hosted-download attachment (`account-required`, `quota-exhausted`). */
  hostedRefusal: text('hosted_refusal', { enum: ['account-required', 'quota-exhausted'] }),
  syncedAt: integer('synced_at'),
  /**
   * Unused since ADR 0011 removed licence codes. Kept until the release after it, so the Worker
   * still running during a deploy can read the table; a later migration drops them.
   */
  licenseCodeHint: text('license_code_hint'),
  activatedAt: integer('activated_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
})

/**
 * Instance-wide settings, one row per key: the instance secret generated when no AIRKINO_SECRET
 * is set (`secret`), and what an administrator sets in Admin › Instance (site origin, mail
 * sender, Trakt app, music tagging, Stremio stream limit).
 */
export const instanceSettings = sqliteTable('instance_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/**
 * Hosted-download traffic this instance metered, per UTC month (ADR 0010): the bytes the
 * hosted node downloaded and uploaded to storage, shown beside the account's allowance (ADR 0011).
 */
export const hostedDownloadUsage = sqliteTable('hosted_download_usage', {
  period: text('period').primaryKey(),
  downloadedBytes: integer('downloaded_bytes').notNull().default(0),
  uploadedBytes: integer('uploaded_bytes').notNull().default(0),
  updatedAt: integer('updated_at').notNull(),
})

/** One-time codes a node joins a downloader with. Only the code's hash is kept. */
/**
 * The node keys joined to a downloader (ADR 0007, ADR 0014). A node downloader has one live node,
 * which the next join replaces; the hosted downloader has one per node the cloud joins to it.
 */
export const downloaderNodes = sqliteTable(
  'downloader_nodes',
  {
    id: text('id').primaryKey(),
    downloaderId: text('downloader_id')
      .notNull()
      .references(() => downloaders.id, { onDelete: 'cascade' }),
    publicKeyJson: text('public_key_json').notNull(),
    keyThumbprint: text('key_thumbprint').notNull(),
    name: text('name'),
    agentVersion: text('agent_version'),
    /** The node's `GOOS/GOARCH`, as it reported when it joined or last said hello. */
    platform: text('platform'),
    joinedAt: integer('joined_at').notNull(),
    /** When the node's last session was last heard from; set as it connects and as it closes. */
    lastSeenAt: integer('last_seen_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves finding a downloader's live node by the key a session proves; a key joins a downloader once.
    uniqueIndex('downloader_nodes_downloader_key_live_idx')
      .on(table.downloaderId, table.keyThumbprint)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
)

export const downloaderJoinCodes = sqliteTable(
  'downloader_join_codes',
  {
    id: text('id').primaryKey(),
    downloaderId: text('downloader_id')
      .notNull()
      .references(() => downloaders.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    usedAt: integer('used_at'),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves the join's lookup of a live code by its hash.
    uniqueIndex('downloader_join_codes_code_hash_live_idx').on(table.codeHash).where(sql`${table.deletedAt} IS NULL`),
    // Serves revoking a downloader's unused codes when a new one is issued.
    index('downloader_join_codes_downloader_unused_idx')
      .on(table.downloaderId)
      .where(sql`${table.usedAt} IS NULL AND ${table.revokedAt} IS NULL AND ${table.deletedAt} IS NULL`),
  ],
)

export const torrentSnapshots = sqliteTable(
  'release_candidate_snapshots',
  {
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    itemJson: text('item_json').notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (table) => [
    uniqueIndex('release_candidate_snapshots_user_id_idx').on(table.userId, table.id),
    index('release_candidate_snapshots_expires_idx').on(table.expiresAt),
  ],
)

export const torrentQuerySnapshots = sqliteTable(
  'torrent_query_snapshots',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    querySignature: text('query_signature').notNull(),
    itemsJson: text('items_json').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (table) => [index('torrent_query_snapshots_expires_idx').on(table.expiresAt)],
)

export const indexers = sqliteTable(
  'indexers',
  {
    id: text('id').primaryKey(),
    description: text('description'),
    kind: text('kind', { enum: INDEXER_KINDS }).notNull(),
    endpoint: text('endpoint').notNull(),
    credentialsJson: text('credentials_json').notNull().default('{}'),
    optionsJson: text('options_json').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    healthStatus: text('health_status', { enum: ['unknown', 'online', 'offline'] })
      .notNull()
      .default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: text('health_checked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'indexers_kind_check',
      sql`${table.kind} IN ('prowlarr', 'knaben', 'jackett', 'torznab', 'yts', 'torrentscsv', 'subsplease')`,
    ),
  ],
)

/** How fulfilment uses an indexer: its search order and the media kinds it is searched for. */
export const indexerPreferences = sqliteTable('indexer_preferences', {
  indexerId: text('indexer_id')
    .primaryKey()
    .references(() => indexers.id, { onDelete: 'cascade' }),
  // Lower is searched first when a request is fulfilled.
  priority: integer('priority').notNull().default(1),
  // A JSON array of `video`, `music` and `book`.
  mediaKindsJson: text('media_kinds_json').notNull().default('["video","music","book"]'),
})

/** One health probe or fulfilment search of an indexer, kept for about a week. */
export const indexerChecks = sqliteTable(
  'indexer_checks',
  {
    id: text('id').primaryKey(),
    indexerId: text('indexer_id')
      .notNull()
      .references(() => indexers.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['probe', 'search'] }).notNull(),
    checkedAt: integer('checked_at').notNull(),
    ok: integer('ok', { mode: 'boolean' }).notNull(),
    latencyMs: integer('latency_ms').notNull(),
    resultCount: integer('result_count'),
    message: text('message'),
  },
  (table) => [
    // Serves the health history and the weekly stats of one indexer.
    index('indexer_checks_indexer_checked_idx').on(table.indexerId, table.checkedAt),
    // Serves pruning old checks.
    index('indexer_checks_checked_idx').on(table.checkedAt),
  ],
)

/** The instance's fulfilment rules (Indexing → Rules), one JSON document. */
export const fulfilmentRules = sqliteTable('fulfilment_rules', {
  id: text('id').primaryKey(),
  rulesJson: text('rules_json').notNull(),
  updatedAt: integer('updated_at').notNull(),
})

/** Titles that are never requested or fetched, even from an imported list. */
export const neverGet = sqliteTable('never_get', {
  mediaKey: text('media_key').primaryKey(),
  title: text('title').notNull(),
  note: text('note'),
  createdAt: integer('created_at').notNull(),
})

/**
 * A member's own never-get list (the "More" menu on a film or series page): their imports never
 * request these titles. The instance-wide list above applies to everyone.
 */
export const memberNeverGet = sqliteTable(
  'member_never_get',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    title: text('title').notNull(),
    note: text('note'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.mediaKey] })],
)

/**
 * A member's request policy (G13): whether their requests are approved without an administrator,
 * and how many of each kind they may make in seven days (null: no limit).
 */
export const requestPolicies = sqliteTable('request_policies', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  autoApprove: integer('auto_approve', { mode: 'boolean' }).notNull().default(false),
  weeklyMovies: integer('weekly_movies'),
  weeklySeasons: integer('weekly_seasons'),
  weeklyAlbums: integer('weekly_albums'),
  weeklyBooks: integer('weekly_books'),
  updatedAt: integer('updated_at').notNull(),
})

export const mediaSources = sqliteTable(
  'media_sources',
  {
    id: text('id').primaryKey(),
    description: text('description'),
    kind: text('kind', { enum: ['tmdb', 'musicbrainz', 'openlibrary'] }).notNull(),
    credentialsJson: text('credentials_json').notNull().default('{}'),
    optionsJson: text('options_json').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    healthStatus: text('health_status', { enum: ['unknown', 'online', 'offline'] })
      .notNull()
      .default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: text('health_checked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('media_sources_kind_check', sql`${table.kind} IN ('tmdb', 'musicbrainz', 'openlibrary')`),
    check('media_sources_health_status_check', sql`${table.healthStatus} IN ('unknown', 'online', 'offline')`),
  ],
)

// Optional metadata providers (OMDb, fanart.tv, Bangumi), one row per provider.
export const metadataAddons = sqliteTable(
  'metadata_addons',
  {
    id: text('id', { enum: METADATA_ADDON_IDS }).primaryKey(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    apiKey: text('api_key'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'metadata_addons_id_check',
      sql`${table.id} IN (${sql.raw(METADATA_ADDON_IDS.map((id) => `'${id}'`).join(', '))})`,
    ),
  ],
)

// The instance's metadata preferences: a single row with id 'instance'.
export const metadataPreferences = sqliteTable(
  'metadata_preferences',
  {
    id: text('id').primaryKey(),
    language: text('language', { enum: ['zh-CN', 'en-US', 'original'] }),
    localizedArtwork: integer('localized_artwork', { mode: 'boolean' }).notNull().default(true),
    refreshInterval: text('refresh_interval', { enum: ['daily', 'weekly', 'monthly'] })
      .notNull()
      .default('weekly'),
    refreshRequestedAt: text('refresh_requested_at'),
    lastRefreshedAt: text('last_refreshed_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('metadata_preferences_language_check', sql`${table.language} IN ('zh-CN', 'en-US', 'original')`),
    check(
      'metadata_preferences_refresh_interval_check',
      sql`${table.refreshInterval} IN ('daily', 'weekly', 'monthly')`,
    ),
  ],
)

// A member's own display language for titles, over the instance's (Settings › Account).
export const memberMetadataPreferences = sqliteTable(
  'member_metadata_preferences',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    language: text('language', { enum: ['zh-CN', 'en-US', 'original'] }).notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('member_metadata_preferences_language_check', sql`${table.language} IN ('zh-CN', 'en-US', 'original')`),
  ],
)

// Whether a library series still airs, by TMDB's status, as the last metadata refresh read it.
// Airing series are refreshed daily; the rest at the instance's refresh interval.
export const seriesAiringStatus = sqliteTable('series_airing_status', {
  tmdbId: integer('tmdb_id').primaryKey(),
  airing: integer('airing', { mode: 'boolean' }).notNull(),
  checkedAt: text('checked_at').notNull(),
})

export const library = sqliteTable(
  'library',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    kind: text('kind', { enum: ['movie', 'tv', 'music', 'book', 'novel'] }).notNull(),
    tmdbId: integer('tmdb_id'),
    savedAt: text('saved_at'),
    watchedAt: text('watched_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('library_user_media_key_idx').on(table.userId, table.mediaKey)],
)

// Replaceable provider data, keyed by source, title and (for series) the quarter read.
// A null schedule records a failed read until `retry_at` elapses.
export const calendarSchedules = sqliteTable('calendar_schedule_snapshots', {
  key: text('key').primaryKey(),
  schedule: text('schedule', { mode: 'json' }).$type<MediaSchedule>(),
  updatedAt: integer('updated_at').notNull(),
  retryAt: integer('retry_at').notNull().default(0),
  failureCount: integer('failure_count').notNull().default(0),
})

// Replaceable provider snapshots. The primary key serves card lookups by language and media key.
export const titleSummaries = sqliteTable(
  'title_summaries',
  {
    mediaKey: text('media_key').notNull(),
    language: text('language').notNull(),
    isArtworkLocalized: integer('is_artwork_localized', { mode: 'boolean' }).notNull(),
    summary: text('summary', { mode: 'json' }).$type<MediaSearchItem>(),
    readAt: integer('read_at').notNull(),
    retryAt: integer('retry_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.language, table.isArtworkLocalized, table.mediaKey] })],
)

// What Play does on a title page for each person (UX: the play menu is a player switch).
export const playerPreferences = sqliteTable('player_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  defaultPlayer: text('default_player', { enum: PLAYER_KINDS }).notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const connectors = sqliteTable(
  'connectors',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    externalAccountId: text('external_account_id').notNull(),
    displayName: text('display_name').notNull().default(''),
    avatarUrl: text('avatar_url'),
    settingsJson: text('settings_json').notNull().default('{}'),
    credentialsEncrypted: text('credentials_encrypted'),
    status: text('status', { enum: ['connected', 'reauth_required', 'error'] })
      .notNull()
      .default('connected'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    lastSyncedAt: text('last_synced_at'),
    lastError: text('last_error'),
    lastResultJson: text('last_result_json'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('connectors_user_kind_idx').on(table.userId, table.kind),
    uniqueIndex('connectors_id_user_idx').on(table.id, table.userId),
  ],
)

/**
 * A public list a member follows (Letterboxd, TMDB, MDBList). Its titles are saved to the
 * member's library on each sync, and new ones are requested under the `request` policy.
 */
export const importLists = sqliteTable(
  'import_lists',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    provider: text('provider', { enum: IMPORT_LIST_PROVIDERS }).notNull(),
    externalId: text('external_id').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    frequency: text('frequency', { enum: IMPORT_LIST_FREQUENCIES }).notNull(),
    policy: text('policy', { enum: IMPORT_POLICIES }).notNull(),
    itemCount: integer('item_count').notNull().default(0),
    inLibraryCount: integer('in_library_count').notNull().default(0),
    lastSyncedAt: text('last_synced_at'),
    lastError: text('last_error'),
    lastResultJson: text('last_result_json'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('import_lists_user_list_idx').on(table.userId, table.provider, table.externalId)],
)

/**
 * The titles an import source (a film connector or a list) has brought in, so a sync can tell
 * new titles from known ones and never asks for the same title twice.
 */
export const importItems = sqliteTable(
  'import_items',
  {
    id: text('id').primaryKey(),
    connectorId: text('connector_id').references(() => connectors.id, { onDelete: 'cascade' }),
    listId: text('list_id').references(() => importLists.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    status: text('status', { enum: ['saved', 'watched'] }).notNull(),
    requestState: text('request_state', { enum: ['none', 'requested', 'skipped'] }),
    firstSeenAt: text('first_seen_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('import_items_connector_media_idx').on(table.connectorId, table.mediaKey),
    uniqueIndex('import_items_list_media_idx').on(table.listId, table.mediaKey),
  ],
)

/** Letterboxd films already looked up on TMDB (`ref` like `letterboxd:harakiri`). */
export const importRefCache = sqliteTable('import_ref_cache', {
  ref: text('ref').primaryKey(),
  /** Null when TMDB knows no such title. */
  mediaKey: text('media_key'),
  resolvedAt: text('resolved_at').notNull(),
})

export const connectorLoginAttempts = sqliteTable(
  'connector_login_attempts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    /** A member's own connector, or the instance music source an administrator signs in. */
    purpose: text('purpose', { enum: CONNECTOR_LOGIN_PURPOSES }).notNull().default('connector'),
    method: text('method').notNull(),
    stateEncrypted: text('state_encrypted'),
    challengeJson: text('challenge_json'),
    responseHash: text('response_hash'),
    responseSubmittedAt: text('response_submitted_at'),
    status: text('status', { enum: ['pending', 'connected', 'expired'] })
      .notNull()
      .default('pending'),
    expiresAt: text('expires_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [check('connector_login_attempts_purpose_check', sql`${table.purpose} IN ('connector', 'music_source')`)],
)

/**
 * A music service account the administrator signs in once for the whole instance (Admin ›
 * Indexers › Music sources). Its account fetches the songs requests and members' downloads take
 * from that service; one live source per platform.
 */
export const musicSources = sqliteTable(
  'music_sources',
  {
    id: text('id').primaryKey(),
    platform: text('platform').notNull(),
    externalAccountId: text('external_account_id').notNull(),
    displayName: text('display_name').notNull().default(''),
    avatarUrl: text('avatar_url'),
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    status: text('status', { enum: MUSIC_SOURCE_STATUSES }).notNull().default('connected'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    /** Lower is searched first when a song is fetched. */
    priority: integer('priority').notNull().default(1),
    healthMessage: text('health_message'),
    healthCheckedAt: integer('health_checked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves finding a platform's live source; one live source per platform.
    uniqueIndex('music_sources_platform_live_idx').on(table.platform).where(sql`${table.deletedAt} IS NULL`),
    check('music_sources_status_check', sql`${table.status} IN ('connected', 'reauth_required', 'error')`),
  ],
)

export const connectorSyncJobs = sqliteTable(
  'connector_sync_jobs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    connectorId: text('connector_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    status: text('status', { enum: ['queued', 'running', 'completed', 'failed'] }).notNull(),
    resultJson: text('result_json'),
    error: text('error'),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: text('lease_expires_at'),
    createdAt: text('created_at').notNull(),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
  },
  (table) => [
    index('connector_sync_jobs_user_created_idx').on(table.userId, table.createdAt),
    uniqueIndex('connector_sync_jobs_user_idempotency_idx').on(table.userId, table.idempotencyKey),
    foreignKey({
      columns: [table.connectorId, table.userId],
      foreignColumns: [connectors.id, connectors.userId],
      name: 'connector_sync_jobs_connector_owner_fk',
    }).onDelete('cascade'),
  ],
)

export const musicCollections = sqliteTable(
  'music_collections',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    connectorId: text('connector_id').references(() => connectors.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['playlist', 'album', 'favorites'] }).notNull(),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    coverUrl: text('cover_url'),
    ownerName: text('owner_name'),
    trackCount: integer('track_count').notNull().default(0),
    libraryAddedAt: text('library_added_at'),
    remoteUpdatedAt: text('remote_updated_at'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('music_collections_user_provider_external_idx').on(table.userId, table.provider, table.externalId),
  ],
)

export const musicTracks = sqliteTable(
  'music_tracks',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    mediaKey: text('media_key').notNull(),
    title: text('title').notNull(),
    artistsJson: text('artists_json').notNull().default('[]'),
    coverUrl: text('cover_url'),
    durationMs: integer('duration_ms'),
    isrcsJson: text('isrcs_json').notNull().default('[]'),
    // The MusicBrainz recording (`musicbrainz:recording:<mbid>`) the song is, and the album
    // (`musicbrainz:release-group:<mbid>`) it is filed under; both null until it is matched.
    recordingKey: text('recording_key'),
    albumKey: text('album_key'),
    // When MusicBrainz was last asked; null means never, so the song waits to be matched.
    musicbrainzCheckedAt: text('musicbrainz_checked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('music_tracks_provider_external_idx').on(table.provider, table.externalId),
    uniqueIndex('music_tracks_media_key_idx').on(table.mediaKey),
    // Serves listTracksToMatch: songs never checked, or not found and checked before a cutoff.
    index('music_tracks_musicbrainz_checked_idx').on(table.musicbrainzCheckedAt),
  ],
)

export const musicReleases = sqliteTable(
  'music_releases',
  {
    id: text('id').primaryKey(),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    title: text('title').notNull(),
    artistsJson: text('artists_json').notNull().default('[]'),
    releaseDate: text('release_date'),
    releaseType: text('release_type', {
      enum: ['album', 'single', 'ep', 'compilation', 'soundtrack', 'live', 'broadcast', 'other', 'unknown'],
    })
      .notNull()
      .default('unknown'),
    providerReleaseType: text('provider_release_type'),
    coverUrl: text('cover_url'),
    metadataUpdatedAt: text('metadata_updated_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('music_releases_provider_external_idx').on(table.provider, table.externalId)],
)

export const musicReleaseTracks = sqliteTable(
  'music_release_tracks',
  {
    id: text('id').primaryKey(),
    releaseId: text('release_id')
      .notNull()
      .references(() => musicReleases.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => musicTracks.id, { onDelete: 'cascade' }),
    discNumber: integer('disc_number'),
    trackNumber: integer('track_number'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [uniqueIndex('music_release_tracks_release_track_idx').on(table.releaseId, table.trackId)],
)

export const musicCollectionTracks = sqliteTable(
  'music_collection_tracks',
  {
    collectionId: text('collection_id')
      .notNull()
      .references(() => musicCollections.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => musicTracks.id, { onDelete: 'cascade' }),
    releaseTrackId: text('release_track_id').references(() => musicReleaseTracks.id, { onDelete: 'set null' }),
    position: integer('position').notNull(),
    addedAt: text('added_at'),
  },
  (table) => [uniqueIndex('music_collection_tracks_collection_position_idx').on(table.collectionId, table.position)],
)

/**
 * Whether a music source's account can fetch a song in full: a cache of the service's answer,
 * checked again after a few hours, shared by every member.
 */
export const musicTrackAvailability = sqliteTable(
  'music_track_availability',
  {
    musicSourceId: text('music_source_id')
      .notNull()
      .references(() => musicSources.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => musicTracks.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['available', 'unavailable', 'unknown'] }).notNull(),
    reason: text('reason', {
      enum: [
        'membership_required',
        'purchase_required',
        'trial_only',
        'region_restricted',
        'removed_or_unlicensed',
        'authentication_required',
        'risk_control',
        'rate_limited',
        'provider_unavailable',
        'provider_error',
        'malformed_response',
      ],
    }),
    providerCode: text('provider_code'),
    providerDetailsJson: text('provider_details_json').notNull().default('{}'),
    checkedAt: text('checked_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    // Serves a song's answer for a source, and the upsert of a check.
    uniqueIndex('music_track_availability_source_track_idx').on(table.musicSourceId, table.trackId),
  ],
)

export const musicDownloadKeys = sqliteTable(
  'music_download_keys',
  {
    id: text('id').primaryKey(),
    keyHash: text('key_hash').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The source whose account fetches the song; null only on keys that expired before sources existed. */
    musicSourceId: text('music_source_id').references(() => musicSources.id, { onDelete: 'cascade' }),
    trackId: text('track_id')
      .notNull()
      .references(() => musicTracks.id, { onDelete: 'cascade' }),
    downloaderId: text('downloader_id')
      .notNull()
      .references(() => downloaders.id, { onDelete: 'cascade' }),
    quality: text('quality', { enum: ['standard', 'exhigh', 'lossless', 'hires'] }).notNull(),
    resourceEncrypted: text('resource_encrypted'),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('music_download_keys_key_hash_idx').on(table.keyHash)],
)

export const mediaSubscriptions = sqliteTable(
  'media_subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type', { enum: ['music_collection', 'movie', 'tv'] }).notNull(),
    subjectKey: text('subject_key').notNull(),
    configJson: text('config_json').notNull().default('{}'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    lastEvaluatedAt: text('last_evaluated_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('media_subscriptions_user_subject_idx').on(table.userId, table.subjectType, table.subjectKey),
  ],
)

// Short leases that keep one worker at a time on a connector login, a sync or a token refresh.
export const dispatchLanes = sqliteTable('dispatch_lanes', {
  key: text('key').primaryKey(),
  leaseOwner: text('lease_owner'),
  leaseExpiresAt: text('lease_expires_at'),
  nextAllowedAt: text('next_allowed_at'),
  updatedAt: text('updated_at').notNull(),
})

export const storages = sqliteTable(
  'storages',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    kind: text('kind', { enum: STORAGE_KINDS }).notNull(),
    endpoint: text('endpoint').notNull(),
    bucket: text('bucket').notNull(),
    region: text('region').notNull().default('auto'),
    prefix: text('prefix'),
    /** Optional administrator-configured capacity limit in bytes for storages that report no quota (S3). */
    capacityBytes: integer('capacity_bytes'),
    credentialsEncrypted: text('credentials_encrypted').notNull(),
    optionsJson: text('options_json').notNull().default('{}'),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    healthStatus: text('health_status', { enum: HEALTH_STATUSES }).notNull().default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: integer('health_checked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('storages_kind_check', sql`${table.kind} IN ('s3', 'zpan', 'google_drive', 'onedrive')`),
    check('storages_health_status_check', sql`${table.healthStatus} IN ('unknown', 'online', 'offline')`),
    // Serves storagesRepo.list() over live storages ordered by creation time.
    index('storages_created_live_idx').on(table.createdAt).where(sql`${table.deletedAt} IS NULL`),
    // Enforces at most one live default storage per instance and serves storagesRepo.getDefault().
    uniqueIndex('storages_default_live_idx')
      .on(table.isDefault)
      .where(sql`${table.isDefault} = 1 AND ${table.deletedAt} IS NULL`),
  ],
)

export const downloadUploads = sqliteTable(
  'download_uploads',
  {
    id: text('id').primaryKey(),
    downloadId: text('download_id')
      .notNull()
      .references(() => downloads.id, { onDelete: 'cascade' }),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'restrict' }),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    objectKey: text('object_key').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type'),
    // The file's position in its torrent's info dictionary, when it comes from a torrent.
    fileIdx: integer('file_idx'),
    // How many files the download archives, as the agent declared; null means one.
    fileCount: integer('file_count'),
    totalBytes: integer('total_bytes').notNull(),
    partSizeBytes: integer('part_size_bytes').notNull(),
    partCount: integer('part_count').notNull(),
    providerUploadId: text('provider_upload_id').notNull(),
    status: text('status', { enum: DOWNLOAD_UPLOAD_STATUSES }).notNull(),
    completedPartsJson: text('completed_parts_json').notNull().default('[]'),
    resultEtag: text('result_etag'),
    expiresAt: integer('expires_at').notNull(),
    completedAt: integer('completed_at'),
    canceledAt: integer('canceled_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('download_uploads_status_check', sql`${table.status} IN ('open', 'completed', 'canceled')`),
    // Serves downloadUploadsRepo.listByDownload(downloadId) for active/recent upload sessions.
    index('download_uploads_download_created_live_idx')
      .on(table.downloadId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Enforces idempotent upload session creation per download over live rows.
    uniqueIndex('download_uploads_download_idempotency_live_idx')
      .on(table.downloadId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
)

export const requests = sqliteTable(
  'requests',
  {
    id: text('id').primaryKey(),
    requestedByUserId: text('requested_by_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    seasonNumber: integer('season_number'),
    // A book request: the format asked for. Null means an ebook (every book request before R17).
    bookFormat: text('book_format', { enum: BOOK_FORMATS }),
    status: text('status', { enum: REQUEST_STATUSES }).notNull(),
    rejectionReason: text('rejection_reason'),
    downloadId: text('download_id').references(() => downloads.id, { onDelete: 'set null' }),
    // A followed season: newly aired episodes are fetched as they appear.
    follow: integer('follow', { mode: 'boolean' }).notNull().default(false),
    // A followed artist or author: `new` gets what comes out from the day of the follow, `all` every one.
    followScope: text('follow_scope', { enum: ARTIST_FOLLOW_SCOPES }),
    // A followed author: the formats each of their books is got in (`ebook`, `audiobook`, `both`).
    followFormat: text('follow_format', { enum: AUTHOR_FOLLOW_FORMATS }),
    // A followed author: the works (JSON array of book media keys) of the follow's year or later
    // already out at its first check, which `new` never requests.
    followKnownJson: text('follow_known_json'),
    // Automatic fulfilment of an approved request: `waiting` when no release passes the rules,
    // `failed` when one was chosen but its download could not start. Both are searched again.
    fulfilment: text('fulfilment', { enum: REQUEST_FULFILMENT_STATES }),
    fulfilmentMessage: text('fulfilment_message'),
    // With `no-release`: how many releases the search found, and why the rules turned them down
    // (JSON array of RejectionReason, most common first).
    fulfilmentFound: integer('fulfilment_found'),
    fulfilmentRejectionsJson: text('fulfilment_rejections_json'),
    lastSearchedAt: integer('last_searched_at'),
    nextSearchAt: integer('next_search_at'),
    // A followed season: the air date (YYYY-MM-DD) of its next episode, when TMDB knows it.
    nextAirDate: text('next_air_date'),
    // The release that fulfils the request: its name, the indexer it came from and its grade.
    releaseTitle: text('release_title'),
    releaseIndexer: text('release_indexer'),
    releaseGrade: text('release_grade'),
    // Display-only snapshot of the requested item ({ title, year, imageUrl }), taken when it was requested.
    displayJson: text('display_json').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('requests_status_check', sql`${table.status} IN ('pending', 'approved', 'completed', 'rejected')`),
    // Enforces one open (pending or approved) request per user for a film, ebook or album.
    uniqueIndex('requests_requester_item_open_idx')
      .on(table.requestedByUserId, table.mediaKey)
      .where(
        sql`${table.seasonNumber} IS NULL AND ${table.bookFormat} IS NULL AND ${table.status} IN ('pending', 'approved') AND ${table.deletedAt} IS NULL`,
      ),
    // Enforces one open (pending or approved) request per user for each format of a book.
    uniqueIndex('requests_requester_book_format_open_idx')
      .on(table.requestedByUserId, table.mediaKey, table.bookFormat)
      .where(
        sql`${table.bookFormat} IS NOT NULL AND ${table.status} IN ('pending', 'approved') AND ${table.deletedAt} IS NULL`,
      ),
    // Enforces one open (pending or approved) request per user for a season of a series.
    uniqueIndex('requests_requester_season_open_idx')
      .on(table.requestedByUserId, table.mediaKey, table.seasonNumber)
      .where(
        sql`${table.seasonNumber} IS NOT NULL AND ${table.status} IN ('pending', 'approved') AND ${table.deletedAt} IS NULL`,
      ),
    // Serves requestsRepo.list for one requester, newest first.
    index('requests_requester_created_live_idx')
      .on(table.requestedByUserId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves requestsRepo.list across every requester, newest first.
    index('requests_created_live_idx').on(table.createdAt).where(sql`${table.deletedAt} IS NULL`),
    // Serves requestsRepo.completeForDownload when the linked download completes.
    index('requests_download_idx').on(table.downloadId),
    // Serves the scheduled search of requests that wait for a release.
    index('requests_next_search_live_idx')
      .on(table.nextSearchAt)
      .where(sql`${table.nextSearchAt} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
)

/** Film and episode files archived to a storage, located by their TMDB and IMDb ids (instance-wide). */
export const mediaFiles = sqliteTable(
  'media_files',
  {
    id: text('id').primaryKey(),
    tmdbId: integer('tmdb_id').notNull(),
    imdbId: text('imdb_id'),
    mediaType: text('media_type', { enum: MEDIA_FILE_MEDIA_TYPES }).notNull(),
    seasonNumber: integer('season_number'),
    episodeNumber: integer('episode_number'),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'restrict' }),
    objectKey: text('object_key').notNull(),
    fileName: text('file_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    // Display-only quality read from the release and file names ({ resolution, source }).
    qualityJson: text('quality_json').notNull(),
    infoHash: text('info_hash'),
    fileIdx: integer('file_idx'),
    downloadId: text('download_id').references(() => downloads.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('media_files_media_type_check', sql`${table.mediaType} IN ('movie', 'series')`),
    // Enforces one live index entry per stored file; serves idempotent indexing and the backfill's anti-join.
    uniqueIndex('media_files_storage_object_live_idx')
      .on(table.storageId, table.objectKey)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves mediaFilesRepo.list by TMDB id (with season and episode for a series).
    index('media_files_tmdb_live_idx')
      .on(table.mediaType, table.tmdbId, table.seasonNumber, table.episodeNumber)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves mediaFilesRepo.list by IMDb id (with season and episode for a series).
    index('media_files_imdb_live_idx')
      .on(table.imdbId, table.seasonNumber, table.episodeNumber)
      .where(sql`${table.imdbId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    // Serves mediaFilesRepo.list without an id filter, newest first.
    index('media_files_created_live_idx').on(table.createdAt).where(sql`${table.deletedAt} IS NULL`),
  ],
)

// ─── Subtitles (Admin › Metadata › Subtitles) ───────────────────────────────

// What subtitles Airkino looks for, and how: a single row with id 'instance'.
export const subtitlePreferences = sqliteTable(
  'subtitle_preferences',
  {
    id: text('id').primaryKey(),
    primaryLanguage: text('primary_language', { enum: ['zh-Hans', 'zh-Hant'] })
      .notNull()
      .default('zh-Hans'),
    fallbackLanguage: text('fallback_language', { enum: ['zh-Hans', 'zh-Hant'] }),
    extraLanguage: text('extra_language', { enum: ['en'] }),
    preferBilingual: integer('prefer_bilingual', { mode: 'boolean' }).notNull().default(true),
    embeddedCounts: integer('embedded_counts', { mode: 'boolean' }).notNull().default(true),
    retryInterval: text('retry_interval', { enum: ['daily', 'weekly'] })
      .notNull()
      .default('daily'),
    retryDays: integer('retry_days').notNull().default(30),
    autoSync: integer('auto_sync', { mode: 'boolean' }).notNull().default(true),
    translationEnabled: integer('translation_enabled', { mode: 'boolean' }).notNull().default(false),
    translationBaseUrl: text('translation_base_url'),
    translationModel: text('translation_model').notNull().default('gpt-4o-mini'),
    /** The translation API key, encrypted with the connector credentials secret. */
    translationKeyEncrypted: text('translation_key_encrypted'),
    translationKeyHint: text('translation_key_hint'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check('subtitle_preferences_retry_days_check', sql`${table.retryDays} IN (0, 7, 30, 90)`),
    check('subtitle_preferences_retry_interval_check', sql`${table.retryInterval} IN ('daily', 'weekly')`),
  ],
)

// The subtitle sites Airkino searches, one row per site, with how its last call went.
export const subtitleSources = sqliteTable(
  'subtitle_sources',
  {
    id: text('id', { enum: ['assrt', 'opensubtitles'] }).primaryKey(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    /** The site's API key (and, for OpenSubtitles, account), encrypted with the connector credentials secret. */
    credentialsEncrypted: text('credentials_encrypted'),
    username: text('username'),
    status: text('status', { enum: ['ok', 'quota', 'error'] }),
    message: text('message'),
    resetAt: text('reset_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [check('subtitle_sources_id_check', sql`${table.id} IN ('assrt', 'opensubtitles')`)],
)

// Subtitles Airkino fetched or translated for an indexed video. Their text lives here; the
// built-in Jellyfin server lists them through jf_media_subtitles rows under a virtual storage.
export const fetchedSubtitles = sqliteTable(
  'fetched_subtitles',
  {
    id: text('id').primaryKey(),
    mediaFileId: text('media_file_id')
      .notNull()
      .references(() => mediaFiles.id, { onDelete: 'cascade' }),
    language: text('language', { enum: ['zh-Hans', 'zh-Hant', 'en'] }).notNull(),
    bilingual: integer('bilingual', { mode: 'boolean' }).notNull().default(false),
    origin: text('origin', { enum: ['assrt', 'opensubtitles', 'machine'] }).notNull(),
    /** The site's own id for the subtitle, so it is not fetched twice. */
    sourceRef: text('source_ref'),
    releaseName: text('release_name'),
    format: text('format', { enum: ['srt', 'vtt', 'ass', 'ssa'] }).notNull(),
    content: text('content').notNull(),
    /** How the timings were fitted to the video: the scale and the shift (ms) applied. */
    syncScale: real('sync_scale'),
    syncOffsetMs: integer('sync_offset_ms'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    index('fetched_subtitles_file_idx').on(table.mediaFileId),
    index('fetched_subtitles_origin_created_idx').on(table.origin, table.createdAt),
  ],
)

// Where the search for an indexed video's Chinese subtitle stands.
export const subtitleSearches = sqliteTable(
  'subtitle_searches',
  {
    mediaFileId: text('media_file_id')
      .primaryKey()
      .references(() => mediaFiles.id, { onDelete: 'cascade' }),
    /** found: a Chinese subtitle exists; missing: still looked for, or no longer once nextSearchAt is null. */
    status: text('status', { enum: ['found', 'missing'] }).notNull(),
    /** found only: where the Chinese subtitle is. */
    foundIn: text('found_in', { enum: ['fetched', 'stored', 'embedded'] }),
    attempts: integer('attempts').notNull().default(0),
    firstSearchedAt: integer('first_searched_at').notNull(),
    lastSearchedAt: integer('last_searched_at').notNull(),
    nextSearchAt: integer('next_search_at'),
  },
  (table) => [
    check('subtitle_searches_status_check', sql`${table.status} IN ('found', 'missing')`),
    index('subtitle_searches_due_idx').on(table.nextSearchAt).where(sql`${table.nextSearchAt} IS NOT NULL`),
  ],
)

/** Passwords a person creates to sign in to the built-in Jellyfin server from a Jellyfin client. */
export const appPasswords = sqliteTable(
  'app_passwords',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    // SHA-256 of the high-entropy secret, which is shown once and never stored.
    secretHash: text('secret_hash').notNull(),
    lastUsedAt: integer('last_used_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves the sign-in lookup by secret; a revoked (deleted) password no longer matches.
    uniqueIndex('app_passwords_secret_live_idx').on(table.secretHash).where(sql`${table.deletedAt} IS NULL`),
    // Serves appPasswordsRepo.listForUser, newest first.
    index('app_passwords_user_created_live_idx')
      .on(table.userId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
)

/** Jellyfin client sessions opened with an app password; they end when the password is revoked. */
export const appPasswordSessions = sqliteTable(
  'app_password_sessions',
  {
    id: text('id').primaryKey(),
    appPasswordId: text('app_password_id')
      .notNull()
      .references(() => appPasswords.id, { onDelete: 'cascade' }),
    // SHA-256 of the access token the client sends on every request.
    tokenHash: text('token_hash').notNull(),
    // Display-only client details ({ client, device, deviceId, version }).
    clientJson: text('client_json').notNull(),
    // Set when the client signs out.
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves the per-request token lookup.
    uniqueIndex('app_password_sessions_token_live_idx').on(table.tokenHash).where(sql`${table.deletedAt} IS NULL`),
    // Serves the app_password_id foreign key when a password is deleted for good.
    index('app_password_sessions_password_idx').on(table.appPasswordId),
  ],
)

/** Scans of a storage folder that add the videos found there to the Jellyfin libraries. */
export const storageScans = sqliteTable(
  'storage_scans',
  {
    id: text('id').primaryKey(),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'restrict' }),
    requestedByUserId: text('requested_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    path: text('path').notNull(),
    collectionType: text('collection_type', { enum: STORAGE_SCAN_COLLECTION_TYPES }).notNull(),
    status: text('status', { enum: STORAGE_SCAN_STATUSES }).notNull(),
    // Where the next page of the listing starts; null before the first page and after the last.
    cursor: text('cursor'),
    addedCount: integer('added_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    unidentifiedCount: integer('unidentified_count').notNull().default(0),
    lastError: text('last_error'),
    finishedAt: integer('finished_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('storage_scans_collection_type_check', sql`${table.collectionType} IN ('movies', 'tvshows')`),
    check('storage_scans_status_check', sql`${table.status} IN ('queued', 'running', 'completed', 'failed')`),
    // Serves storageScansRepo.list, newest first.
    index('storage_scans_created_live_idx').on(table.createdAt).where(sql`${table.deletedAt} IS NULL`),
    // Serves storageScansRepo.listStalled.
    index('storage_scans_unfinished_idx')
      .on(table.updatedAt)
      .where(sql`${table.status} IN ('queued', 'running') AND ${table.deletedAt} IS NULL`),
    // Serves the storage_id foreign key.
    index('storage_scans_storage_idx').on(table.storageId),
    // Serves the requested_by_user_id foreign key.
    index('storage_scans_requester_idx').on(table.requestedByUserId),
  ],
)

// Video files a storage scan could not identify, one row per stored file (G19). A later scan
// refreshes an unidentified row but never offers a skipped or matched file again.
export const storageScanFiles = sqliteTable(
  'storage_scan_files',
  {
    id: text('id').primaryKey(),
    scanId: text('scan_id')
      .notNull()
      .references(() => storageScans.id, { onDelete: 'cascade' }),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'cascade' }),
    // The storage's key for the file, and its path from the storage root.
    objectKey: text('object_key').notNull(),
    path: text('path').notNull(),
    name: text('name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    collectionType: text('collection_type', { enum: STORAGE_SCAN_COLLECTION_TYPES }).notNull(),
    status: text('status', { enum: STORAGE_SCAN_FILE_STATUSES }).notNull(),
    reason: text('reason', { enum: ['no_match', 'failed'] }).notNull(),
    error: text('error'),
    guessTitle: text('guess_title').notNull(),
    guessYear: integer('guess_year'),
    guessSeason: integer('guess_season'),
    guessEpisode: integer('guess_episode'),
    // Whether a TMDB search for the guessed title found a likely match when the scan recorded it.
    guessed: integer('guessed', { mode: 'boolean' }).notNull().default(false),
    // What the storage reports about the video (StoredFileMedia as JSON), when it reports anything.
    mediaJson: text('media_json'),
    matchKind: text('match_kind', { enum: ['movie', 'tv'] }),
    matchTmdbId: integer('match_tmdb_id'),
    matchSeason: integer('match_season'),
    matchEpisode: integer('match_episode'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    check('storage_scan_files_status_check', sql`${table.status} IN ('unidentified', 'matched', 'skipped')`),
    check('storage_scan_files_reason_check', sql`${table.reason} IN ('no_match', 'failed')`),
    check('storage_scan_files_collection_type_check', sql`${table.collectionType} IN ('movies', 'tvshows')`),
    check(
      'storage_scan_files_match_kind_check',
      sql`${table.matchKind} IS NULL OR ${table.matchKind} IN ('movie', 'tv')`,
    ),
    // One row per stored file; serves the upsert a scan makes.
    uniqueIndex('storage_scan_files_object_idx').on(table.storageId, table.objectKey),
    // Serves storageScanFilesRepo.list, by status, oldest found first.
    index('storage_scan_files_status_idx').on(table.status, table.createdAt),
    // Serves the scan_id foreign key.
    index('storage_scan_files_scan_idx').on(table.scanId),
  ],
)

// The built-in Jellyfin server's own tables (jf_ prefix), owned by @tftt/airfin-core and kept
// in its schema. They are re-exported here so drizzle-kit generates their migrations.
export {
  customListItems as jfCustomListItems,
  customLists as jfCustomLists,
  libraries as jfLibraries,
  liveTvChannels as jfLiveTvChannels,
  liveTvPrograms as jfLiveTvPrograms,
  liveTvSources as jfLiveTvSources,
  mediaFiles as jfMediaFiles,
  mediaItems as jfMediaItems,
  mediaSubtitles as jfMediaSubtitles,
  playbackHistory as jfPlaybackHistory,
  plugins as jfPlugins,
  userPlayback as jfUserPlayback,
  userPreferences as jfUserPreferences,
} from '@tftt/airfin-core/schema'

export type User = typeof user.$inferSelect
export type RequestRow = typeof requests.$inferSelect
export type StorageRow = typeof storages.$inferSelect
export type NewStorageRow = typeof storages.$inferInsert
export type DownloadUploadRow = typeof downloadUploads.$inferSelect
export type NewDownloadUploadRow = typeof downloadUploads.$inferInsert
export type Downloader = typeof downloaders.$inferSelect
export type DownloaderNode = typeof downloaderNodes.$inferSelect
export type InstanceRegistrationRow = typeof instanceRegistrations.$inferSelect
export type NewDownloader = typeof downloaders.$inferInsert
export type TorrentSnapshot = typeof torrentSnapshots.$inferSelect
export type NewTorrentSnapshot = typeof torrentSnapshots.$inferInsert
export type Indexer = typeof indexers.$inferSelect
export type IndexerCheckRow = typeof indexerChecks.$inferSelect
export type NewIndexer = typeof indexers.$inferInsert
export type MediaSource = typeof mediaSources.$inferSelect
export type NewMediaSource = typeof mediaSources.$inferInsert
export type LibraryItem = typeof library.$inferSelect
export type NewLibraryItem = typeof library.$inferInsert
export type Connector = typeof connectors.$inferSelect
export type ConnectorLoginAttempt = typeof connectorLoginAttempts.$inferSelect
export type ConnectorSyncJob = typeof connectorSyncJobs.$inferSelect
export type MusicCollection = typeof musicCollections.$inferSelect
export type MusicTrackRow = typeof musicTracks.$inferSelect
export type MusicReleaseRow = typeof musicReleases.$inferSelect
export type MusicReleaseTrackRow = typeof musicReleaseTracks.$inferSelect
export type MusicDownloadKey = typeof musicDownloadKeys.$inferSelect
export type MediaSubscription = typeof mediaSubscriptions.$inferSelect
export type DispatchLane = typeof dispatchLanes.$inferSelect
export type MediaFileRow = typeof mediaFiles.$inferSelect

// One Stremio addon token per user. The token itself is derived from token_id with a
// server secret, so it can be shown again; only its hash is looked up.
export const stremioTokens = sqliteTable('stremio_tokens', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  tokenId: text('token_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  createdAt: integer('created_at').notNull(),
})
export type StremioTokenRow = typeof stremioTokens.$inferSelect

// Notification channels: an administrator's (user_id null, routed by the event matrix) or a
// member's own (one per member, with the events they want on it). config is the kind's settings
// without its credentials; those (bot tokens, keys, webhook URLs, signing secrets) are sealed with
// connectorCredentialsSecret in secrets_encrypted, and secret_hints keeps them masked for display.
export const notificationChannels = sqliteTable(
  'notification_channels',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: NOTIFICATION_CHANNEL_KINDS }).notNull(),
    label: text('label').notNull(),
    config: text('config', { mode: 'json' }).$type<NotificationChannelConfig>().notNull(),
    secretsEncrypted: text('secrets_encrypted'),
    secretHints: text('secret_hints', { mode: 'json' }).$type<NotificationChannelConfig>().notNull(),
    language: text('language', { enum: NOTIFICATION_LANGUAGES }).notNull(),
    events: text('events', { mode: 'json' }).$type<MemberNotificationEvent[]>(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    lastSentAt: integer('last_sent_at'),
    lastError: text('last_error'),
  },
  (table) => [
    uniqueIndex('notification_channels_user_idx').on(table.userId),
    check(
      'notification_channels_kind_check',
      sql`${table.kind} IN ('telegram', 'bark', 'wecom', 'email', 'ntfy', 'discord', 'webhook')`,
    ),
    check('notification_channels_language_check', sql`${table.language} IN ('zh', 'en')`),
  ],
)

// The event × channel matrix: a row is a cell somebody set. target is a channel id or 'requester'.
export const notificationRoutes = sqliteTable(
  'notification_routes',
  {
    event: text('event', { enum: NOTIFICATION_EVENTS }).notNull(),
    target: text('target').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.event, table.target] })],
)

// Notifications on their way to one channel. New episodes of one season wait an hour under one
// group key and go out together.
export const notificationDeliveries = sqliteTable(
  'notification_deliveries',
  {
    id: text('id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    event: text('event', { enum: NOTIFICATION_EVENTS }).notNull(),
    groupKey: text('group_key'),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: ['pending', 'sending', 'sent', 'failed'] }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    deliverAfter: integer('deliver_after').notNull(),
    createdAt: integer('created_at').notNull(),
    sentAt: integer('sent_at'),
    error: text('error'),
  },
  (table) => [
    index('notification_deliveries_group_idx').on(table.channelId, table.groupKey, table.status),
    index('notification_deliveries_due_idx').on(table.status, table.deliverAfter),
    index('notification_deliveries_sent_idx').on(table.channelId, table.sentAt),
    check('notification_deliveries_status_check', sql`${table.status} IN ('pending', 'sending', 'sent', 'failed')`),
  ],
)

// Health checks failing in a row (node:<id>, storage:<id>, indexer:<id>); a passing check
// deletes the row. alerted: the administrators were told about this run.
export const notificationHealth = sqliteTable('notification_health', {
  subject: text('subject').primaryKey(),
  failures: integer('failures').notNull(),
  alerted: integer('alerted', { mode: 'boolean' }).notNull().default(false),
  updatedAt: integer('updated_at').notNull(),
})

/** Albums the drive holds (instance-wide), named by MusicBrainz; their tracks are music_library_files. */
export const musicLibraryAlbums = sqliteTable(
  'music_library_albums',
  {
    id: text('id').primaryKey(),
    // The MusicBrainz release group, `musicbrainz:release-group:<mbid>`.
    albumKey: text('album_key').notNull(),
    title: text('title').notNull(),
    artist: text('artist'),
    // The album's first credited artist, `musicbrainz:artist:<mbid>`.
    artistKey: text('artist_key'),
    releaseYear: text('release_year'),
    coverUrl: text('cover_url'),
    genresJson: text('genres_json').notNull().default('[]'),
    // The track list files are placed on ({ discNumber, trackNumber, title, recordingKey, durationMs }[]).
    tracksJson: text('tracks_json').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('music_library_albums_album_key_idx').on(table.albumKey),
    index('music_library_albums_artist_key_idx').on(table.artistKey),
  ],
)

/** Audio files archived to a storage, each placed on its album's track list. */
export const musicLibraryFiles = sqliteTable(
  'music_library_files',
  {
    id: text('id').primaryKey(),
    albumId: text('album_id')
      .notNull()
      .references(() => musicLibraryAlbums.id, { onDelete: 'cascade' }),
    discNumber: integer('disc_number').notNull().default(1),
    trackNumber: integer('track_number'),
    title: text('title').notNull(),
    // The MusicBrainz recording, `musicbrainz:recording:<mbid>`, when the file matched a listed track.
    recordingKey: text('recording_key'),
    durationMs: integer('duration_ms'),
    format: text('format').notNull(),
    // A lossless file's resolution as its release names it (`24bit-96kHz`); null when unnamed.
    bitDepth: integer('bit_depth'),
    sampleRateHz: integer('sample_rate_hz'),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'restrict' }),
    objectKey: text('object_key').notNull(),
    fileName: text('file_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    downloadId: text('download_id').references(() => downloads.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // One live entry per stored file; serves idempotent indexing and the backfill's anti-join.
    uniqueIndex('music_library_files_storage_object_live_idx')
      .on(table.storageId, table.objectKey)
      .where(sql`${table.deletedAt} IS NULL`),
    index('music_library_files_album_idx').on(table.albumId, table.discNumber, table.trackNumber),
  ],
)
export type MusicLibraryAlbumRow = typeof musicLibraryAlbums.$inferSelect
export type MusicLibraryFileRow = typeof musicLibraryFiles.$inferSelect

/**
 * Resolved album covers and artist photos kept across requests, keyed by subject key
 * (`musicbrainz:release-group:<mbid>`, `musicbrainz:release:<mbid>`, `musicbrainz:artist:<mbid>`,
 * or `deezer:artist-name:<name>`). A `missing` row remembers that nothing was found until
 * `expires_at`.
 */
export const musicArtworks = sqliteTable(
  'music_artworks',
  {
    id: text('id').primaryKey(),
    subjectKey: text('subject_key').notNull(),
    status: text('status', { enum: MUSIC_ARTWORK_STATUSES }).notNull(),
    imageUrl: text('image_url'),
    thumbnailUrl: text('thumbnail_url'),
    checkedAt: integer('checked_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check(
      'music_artworks_status_check',
      sql`${table.status} IN (${sql.raw(MUSIC_ARTWORK_STATUSES.map((value) => `'${value}'`).join(', '))})`,
    ),
    // Serves musicArtworkRepo.find(keys) and upsert of resolved artwork over live rows.
    uniqueIndex('music_artworks_subject_key_live_idx').on(table.subjectKey).where(sql`${table.deletedAt} IS NULL`),
  ],
)

export interface StoredMusicArtistProfile {
  backgroundUrl: string | null
  photoUrl: string | null
  biography: MusicArtistDetails['biography']
}

/**
 * Resolved artist profile extras (wide background, fallback photo, biography) kept per MusicBrainz
 * artist with a long freshness so opening an artist page does not re-read external profile sources.
 */
export const musicArtistProfiles = sqliteTable(
  'music_artist_profiles',
  {
    id: text('id').primaryKey(),
    artistKey: text('artist_key').notNull(),
    status: text('status', { enum: MUSIC_ARTWORK_STATUSES }).notNull(),
    profileJson: text('profile_json', { mode: 'json' }).$type<StoredMusicArtistProfile>().notNull(),
    checkedAt: integer('checked_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check(
      'music_artist_profiles_status_check',
      sql`${table.status} IN (${sql.raw(MUSIC_ARTWORK_STATUSES.map((value) => `'${value}'`).join(', '))})`,
    ),
    // Serves musicArtistProfilesRepo.get(artistKey) and upsert of resolved profiles over live rows.
    uniqueIndex('music_artist_profiles_artist_key_live_idx').on(table.artistKey).where(sql`${table.deletedAt} IS NULL`),
  ],
)
export type MusicArtworkRow = typeof musicArtworks.$inferSelect
export type MusicArtistProfileRow = typeof musicArtistProfiles.$inferSelect

/** Books the drive holds (instance-wide), named by Open Library; their files are book_library_files. */
export const bookLibraryBooks = sqliteTable(
  'book_library_books',
  {
    id: text('id').primaryKey(),
    // The Open Library work, `openlibrary:work:OL…W`.
    bookKey: text('book_key').notNull(),
    title: text('title').notNull(),
    authorsJson: text('authors_json').notNull().default('[]'),
    firstPublishYear: integer('first_publish_year'),
    coverUrl: text('cover_url'),
    subjectsJson: text('subjects_json').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('book_library_books_book_key_idx').on(table.bookKey)],
)

/**
 * Files of a book archived to a storage: an ebook file (EPUB, PDF…), or an audiobook part (one
 * M4B, or one MP3 per chapter, in `part_number` order).
 */
export const bookLibraryFiles = sqliteTable(
  'book_library_files',
  {
    id: text('id').primaryKey(),
    bookId: text('book_id')
      .notNull()
      .references(() => bookLibraryBooks.id, { onDelete: 'cascade' }),
    format: text('format', { enum: BOOK_FORMATS }).notNull(),
    // The file's own format: `epub`, `pdf`, `m4b`, `mp3`…
    fileFormat: text('file_format').notNull(),
    // An audiobook part's position and title, read from its name; null for an ebook file.
    partNumber: integer('part_number'),
    title: text('title').notNull(),
    storageId: text('storage_id')
      .notNull()
      .references(() => storages.id, { onDelete: 'restrict' }),
    objectKey: text('object_key').notNull(),
    fileName: text('file_name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    downloadId: text('download_id').references(() => downloads.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // One live entry per stored file; serves idempotent indexing and the backfill's anti-join.
    uniqueIndex('book_library_files_storage_object_live_idx')
      .on(table.storageId, table.objectKey)
      .where(sql`${table.deletedAt} IS NULL`),
    index('book_library_files_book_idx').on(table.bookId, table.format, table.partNumber),
  ],
)

/** Where each member is in each format of a book: reading and listening are kept apart. */
export const bookProgress = sqliteTable(
  'book_progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    bookKey: text('book_key').notNull(),
    format: text('format', { enum: BOOK_FORMATS }).notNull(),
    // Ebook: the file and its EPUB CFI or PDF page. Audiobook: the part file and the second in it.
    fileId: text('file_id').notNull(),
    location: text('location').notNull(),
    // 0–1 through the whole book, and the chapter it is in, for the cards and the detail page.
    fraction: real('fraction').notNull(),
    chapter: text('chapter'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.bookKey, table.format] }),
    index('book_progress_user_updated_idx').on(table.userId, table.updatedAt),
  ],
)
/** Passages each member marked in an ebook file, and the notes they wrote on them. */
export const bookAnnotations = sqliteTable(
  'book_annotations',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    fileId: text('file_id')
      .notNull()
      .references(() => bookLibraryFiles.id, { onDelete: 'cascade' }),
    // An EPUB CFI range, or `page:<n>` in a PDF.
    location: text('location').notNull(),
    quote: text('quote').notNull(),
    color: text('color', { enum: BOOK_ANNOTATION_COLORS }).notNull(),
    note: text('note'),
    chapter: text('chapter'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check(
      'book_annotations_color_check',
      sql`${table.color} IN (${sql.raw(BOOK_ANNOTATION_COLORS.map((color) => `'${color}'`).join(', '))})`,
    ),
    // Serves the reader's list of the member's live annotations in one file.
    index('book_annotations_user_file_live_idx').on(table.userId, table.fileId).where(sql`${table.deletedAt} IS NULL`),
  ],
)
export type BookLibraryBookRow = typeof bookLibraryBooks.$inferSelect
export type BookAnnotationRow = typeof bookAnnotations.$inferSelect
export type BookLibraryFileRow = typeof bookLibraryFiles.$inferSelect
export type BookProgressRow = typeof bookProgress.$inferSelect

export const backgroundTasks = sqliteTable(
  'background_tasks',
  {
    id: text('id').primaryKey(),
    runId: text('run_id').notNull(),
    status: text('status', { enum: BACKGROUND_TASK_STATUSES }).notNull(),
    trigger: text('trigger', { enum: BACKGROUND_TASK_TRIGGERS }).notNull(),
    failure: text('failure', { enum: BACKGROUND_TASK_FAILURES }),
    queuedAt: integer('queued_at').notNull(),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check(
      'background_task_status',
      sql`${table.status} in (${sql.raw(BACKGROUND_TASK_STATUSES.map((value) => `'${value}'`).join(', '))})`,
    ),
    check(
      'background_task_trigger',
      sql`${table.trigger} in (${sql.raw(BACKGROUND_TASK_TRIGGERS.map((value) => `'${value}'`).join(', '))})`,
    ),
    check(
      'background_task_failure',
      sql`${table.failure} in (${sql.raw(BACKGROUND_TASK_FAILURES.map((value) => `'${value}'`).join(', '))})`,
    ),
  ],
)

/**
 * A member following a web novel for its new chapters (ADR 0018). Nothing is got: the check tells
 * them when chapters appear. `newChapters` counts those since they last opened the novel; a novel
 * that turns finished ends its follows (`endedAt`), which stay listed until the member removes them.
 */
export const novelFollows = sqliteTable(
  'novel_follows',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    mediaKey: text('media_key').notNull(),
    title: text('title').notNull(),
    author: text('author').notNull().default(''),
    coverUrl: text('cover_url'),
    newChapters: integer('new_chapters').notNull().default(0),
    endedAt: integer('ended_at'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('novel_follows_user_novel_idx').on(table.userId, table.mediaKey),
    // Serves the check's lookup of a novel's live followers.
    index('novel_follows_novel_live_idx').on(table.mediaKey).where(sql`${table.endedAt} IS NULL`),
  ],
)

/**
 * What the follow check last saw of a followed novel, shared by all its followers: its newest
 * chapter and how many it had. A novel is checked at most once an hour.
 */
export const novelWatches = sqliteTable(
  'novel_watches',
  {
    mediaKey: text('media_key').primaryKey(),
    lastChapterId: text('last_chapter_id'),
    lastChapterTitle: text('last_chapter_title'),
    chapterCount: integer('chapter_count').notNull(),
    checkedAt: integer('checked_at').notNull(),
  },
  (table) => [index('novel_watches_checked_idx').on(table.checkedAt)],
)
export type NovelFollowRow = typeof novelFollows.$inferSelect
export type NovelWatchRow = typeof novelWatches.$inferSelect

/**
 * Kept snapshots of music charts (Deezer, Apple Music, Spotify/kworb) with MusicBrainz ids and
 * covers already resolved. Views read from this table; a scheduled job refreshes due rows.
 */
export const musicChartSnapshots = sqliteTable(
  'music_chart_snapshots',
  {
    id: text('id').primaryKey(),
    chartId: text('chart_id', { enum: MUSIC_CHART_IDS }).notNull(),
    // Empty, genre id or country code, with :page:size appended for pages outside the shared prefix.
    scope: text('scope').notNull(),
    totalResults: integer('total_results').notNull(),
    entriesJson: text('entries_json', { mode: 'json' }).$type<MusicChartItem[]>().notNull(),
    refreshedAt: integer('refreshed_at'),
    lastReadAt: integer('last_read_at'),
    nextRefreshAt: integer('next_refresh_at').notNull(),
    lastErrorAt: integer('last_error_at'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check(
      'music_chart_snapshots_chart_id_check',
      sql`${table.chartId} IN (${sql.raw(MUSIC_CHART_IDS.map((id) => `'${id}'`).join(', '))})`,
    ),
    // One live snapshot per chart and scope; serves point lookups on views and upserts on refresh.
    uniqueIndex('music_chart_snapshots_chart_scope_live_idx')
      .on(table.chartId, table.scope)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves the scheduled refresh job's query for stale snapshots due to refresh, oldest due first.
    index('music_chart_snapshots_due_live_idx').on(table.nextRefreshAt).where(sql`${table.deletedAt} IS NULL`),
  ],
)
export type MusicChartSnapshotRow = typeof musicChartSnapshots.$inferSelect

export const readingCards = sqliteTable('reading_cards', {
  mediaKey: text('media_key').primaryKey(),
  card: text('card', { mode: 'json' }).$type<ReadingCard>(),
  retryAt: integer('retry_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
})

export const bookIdentities = sqliteTable('book_identities', {
  mediaKey: text('media_key').primaryKey(),
  workKey: text('work_key'),
  doubanAuthorIds: text('douban_author_ids', { mode: 'json' }).$type<string[]>(),
  retryAt: integer('retry_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
})
