import { DOWNLOAD_RESOURCE_KINDS, DOWNLOAD_STAGES, DOWNLOAD_STATUSES } from '@shared/downloads'
import { JOB_KINDS, JOB_STATUSES } from '@shared/jobs'
import {
  METADATA_SOURCE_HEALTH_STATUSES,
  METADATA_SOURCE_PROVIDERS,
  METADATA_SOURCE_ROLES,
} from '@shared/metadata-sources'
import { SITE_SETTING_KEYS, USER_SETTING_KEYS } from '@shared/settings'
import {
  DOWNLOAD_UPLOAD_STATUSES,
  DOWNLOADER_KINDS,
  INDEXER_CHECK_KINDS,
  INDEXER_KINDS,
  MUSIC_SOURCE_STATUSES,
} from '@shared/types/acquisition'
import { HEALTH_STATUSES } from '@shared/types/common'
import { APP_PASSWORD_KINDS } from '@shared/types/identity'
import {
  STORAGE_SCAN_COLLECTION_TYPES,
  STORAGE_SCAN_FILE_REASONS,
  STORAGE_SCAN_FILE_STATUSES,
  STORAGE_SCAN_MATCH_KINDS,
  SUBTITLE_FORMATS,
  SUBTITLE_FOUND_IN,
  SUBTITLE_LANGUAGES,
  SUBTITLE_ORIGINS,
  SUBTITLE_SEARCH_STATUSES,
} from '@shared/types/library'
import { MEDIA_SOURCE_CONNECTIONS } from '@shared/types/metadata'
import {
  type MemberNotificationEvent,
  NOTIFICATION_CHANNEL_KINDS,
  NOTIFICATION_DELIVERY_STATUSES,
  NOTIFICATION_EVENTS,
  NOTIFICATION_LANGUAGES,
  type NotificationChannelConfig,
} from '@shared/types/notifications'
import { HOSTED_ATTACHMENT_STATUSES, HOSTED_QUEUE_REASONS } from '@shared/types/platform'
import { REQUEST_FULFILMENT_STATES, REQUEST_STATUSES } from '@shared/types/requests'
import { BOOK_ANNOTATION_COLORS, MUSIC_AVAILABILITY_REASONS, MUSIC_DOWNLOAD_STATUSES } from '@shared/types/shelf'
import { STORAGE_KINDS } from '@shared/types/storage'
import type { ConnectorPlaylist, SubscriptionCheckResult } from '@shared/types/subscriptions'
import {
  AUTHOR_FOLLOW_FORMATS,
  CONNECTOR_LOGIN_PURPOSES,
  CONNECTOR_LOGIN_STATUSES,
  CONNECTOR_STATUSES,
  IMPORT_LIST_FREQUENCIES,
  SUBSCRIPTION_ACTIONS,
  SUBSCRIPTION_ITEM_STATES,
  SUBSCRIPTION_SCOPES,
  SUBSCRIPTION_SOURCES,
} from '@shared/types/subscriptions'
import {
  customListItems as jfCustomListItems,
  customLists as jfCustomLists,
  libraries as jfLibraries,
  mediaFiles as jfMediaFiles,
  mediaItemExternalIds as jfMediaItemExternalIds,
  mediaItems as jfMediaItems,
  mediaSubtitles as jfMediaSubtitles,
  playbackHistory as jfPlaybackHistory,
  plugins as jfPlugins,
  userPlayback as jfUserPlayback,
  userPreferences as jfUserPreferences,
} from '@tftt/airfin-core/schema'
import { type Column, sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

/** `column IN (...values)`, for a CHECK that holds a column to the values shared code defines. */
function oneOf(column: Column, values: readonly string[]) {
  return sql`${column} IN (${sql.raw(values.map((value) => `'${value}'`).join(', '))})`
}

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
    /** Set when an administrator removed the member: they cannot sign in, and their data is deleted 30 days later. */
    removedAt: integer('removed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    // Serves Better Auth's lookup of an account by email; an email names one member.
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
  // Serves Better Auth's listing of a member's sessions, and the user_id foreign key.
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
  // Serves Better Auth's listing of a member's accounts, and the user_id foreign key.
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
  // Serves Better Auth's lookup of a verification by its identifier.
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
  (table) => [
    // Serves Better Auth's listing of a member's passkeys, and the user_id foreign key.
    index('passkeys_user_idx').on(table.userId),
    // Serves Better Auth's lookup of the passkey a sign-in names.
    index('passkeys_credential_idx').on(table.credentialID),
  ],
)

/**
 * Consecutive failed password sign-ins per email; five in a row lock that email for five minutes.
 * A successful sign-in tombstones the row, and the next failure starts it again.
 */
export const signInLockouts = sqliteTable('sign_in_lockouts', {
  email: text('email').primaryKey(),
  failures: integer('failures').notNull(),
  lockedUntil: integer('locked_until', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
})

/**
 * The site's settings, one row per key (shared/settings.ts gives each key's type). A value is
 * JSON in `value`, or for a secret, that JSON sealed with the credentials secret in
 * `value_encrypted`. Clearing a setting leaves its row as a tombstone.
 */
export const siteSettings = sqliteTable(
  'site_settings',
  {
    key: text('key', { enum: SITE_SETTING_KEYS }).primaryKey(),
    value: text('value'),
    valueEncrypted: text('value_encrypted'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('site_settings_key_check', oneOf(table.key, SITE_SETTING_KEYS)),
    check('site_settings_value_check', sql`(${table.value} IS NULL) <> (${table.valueEncrypted} IS NULL)`),
  ],
)

/** A member's settings, one row per member and key (shared/settings.ts gives each key's type). */
export const userSettings = sqliteTable(
  'user_settings',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    key: text('key', { enum: USER_SETTING_KEYS }).notNull(),
    value: text('value').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.key] }),
    check('user_settings_key_check', oneOf(table.key, USER_SETTING_KEYS)),
  ],
)

/**
 * Every queued or leased run (ADR 0024): a run of a background task, a connector sync, a list sync
 * or a storage scan. `payload` says what to do, `progress` where a run in several passes has got
 * to and `result` what it produced, each as JSON its kind defines. A queued job waits for
 * `run_after`; a running one is held by `lease_owner` until `lease_expires_at`, after which
 * anyone may take it over. Rows are never deleted by a member, so there is no tombstone: finished
 * runs of the kinds that keep no history are purged once they are old.
 */
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: JOB_KINDS }).notNull(),
    // At most one unfinished job of a kind holds a key; finished jobs keep theirs as history.
    dedupeKey: text('dedupe_key'),
    payload: text('payload').notNull(),
    progress: text('progress'),
    status: text('status', { enum: JOB_STATUSES }).notNull(),
    // Starts since the job last moved on; a job started too often without moving on fails.
    attempts: integer('attempts').notNull().default(0),
    runAfter: integer('run_after').notNull(),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: integer('lease_expires_at'),
    result: text('result'),
    error: text('error'),
    requestedByUserId: text('requested_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('jobs_kind_check', oneOf(table.kind, JOB_KINDS)),
    check('jobs_status_check', oneOf(table.status, JOB_STATUSES)),
    // One live unfinished job per kind and key: the conflict jobsRepo.insert relies on. Also
    // serves jobsRepo.listUnfinished.
    uniqueIndex('jobs_kind_key_unfinished_idx')
      .on(table.kind, table.dedupeKey)
      .where(sql`${table.status} IN ('queued', 'running') AND ${table.deletedAt} IS NULL`),
    // Serves jobsRepo.listRecentByKeys: the latest jobs that held a key.
    index('jobs_kind_key_created_idx').on(table.kind, table.dedupeKey, table.createdAt),
    // Serves jobsRepo.list (a kind's jobs, newest first) and jobsRepo.purgeFinished.
    index('jobs_kind_created_idx').on(table.kind, table.createdAt),
    // Serves the requested_by_user_id foreign key.
    index('jobs_requester_idx').on(table.requestedByUserId),
  ],
)

/**
 * Short claims on a key (ADR 0024): one worker at a time on a connector login, a token refresh
 * or a metadata backfill, and each accepted DPoP proof until it could no longer be replayed. A
 * claim ends when it expires; releasing one expires it at once. A tombstoned claim holds nothing.
 * Expired rows are purged.
 */
export const leases = sqliteTable('leases', {
  key: text('key').primaryKey(),
  owner: text('owner').notNull(),
  expiresAt: integer('expires_at').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
})

/**
 * A member's download of a release or a song (ADR 0014): what to fetch, the node it runs on and
 * how far it has got. `updated_at` is also the revision a change must name.
 */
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
    resourceKind: text('resource_kind', { enum: DOWNLOAD_RESOURCE_KINDS }).notNull(),
    resourceKey: text('resource_key').notNull(),
    downloaderId: text('downloader_id')
      .notNull()
      .references(() => downloaders.id, { onDelete: 'restrict' }),
    storageId: text('storage_id').references(() => storages.id, { onDelete: 'restrict' }),
    infoHash: text('info_hash'),
    specJson: text('spec_json').notNull(),
    status: text('status', { enum: DOWNLOAD_STATUSES }).notNull(),
    stage: text('stage', { enum: DOWNLOAD_STAGES }),
    downloadedBytes: integer('downloaded_bytes').notNull().default(0),
    storageUploadedBytes: integer('storage_uploaded_bytes').notNull().default(0),
    totalBytes: integer('total_bytes'),
    downloadBps: integer('download_bps').notNull().default(0),
    storageUploadBps: integer('storage_upload_bps').notNull().default(0),
    resultObjectId: text('result_object_id'),
    resultName: text('result_name'),
    resultTargetFolder: text('result_target_folder'),
    error: text('error'),
    /** When its suspension (a member's pause) was created; cleared as it resumes. */
    suspensionCreatedAt: integer('suspension_created_at'),
    /** When its cancellation was created. */
    cancellationCreatedAt: integer('cancellation_created_at'),
    /** The node that claimed the download and runs it; null until one does (ADR 0014). */
    downloaderNodeId: text('downloader_node_id').references(() => downloaderNodes.id, { onDelete: 'set null' }),
    /** Why a hosted download waits in the cloud's queue, while its status is `queued`. */
    queueReason: text('queue_reason', { enum: HOSTED_QUEUE_REASONS }),
    /** Started without naming a downloader, so the routing order chose it and may move it (ADR 0014). */
    isAutoRouted: integer('is_auto_routed', { mode: 'boolean' }).notNull().default(false),
    /** The request it fetches for; a retry fetches for the same one (ADR 0024). */
    requestId: text('request_id').references((): AnySQLiteColumn => requests.id, { onDelete: 'set null' }),
    /**
     * The member it fetches for, the requester of its request, which the requests pass when it
     * starts, so acquisition does not follow `request_id` (ADR 0025); null without a request. No
     * foreign key: SQLite adds a column's without its ON DELETE, which would keep a removed member.
     */
    forUserId: text('for_user_id'),
    /** The indexer its release was found on, when automatic fulfilment chose it. */
    indexerId: text('indexer_id').references((): AnySQLiteColumn => indexers.id, { onDelete: 'set null' }),
    completedAt: integer('completed_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('downloads_status_check', oneOf(table.status, DOWNLOAD_STATUSES)),
    check('downloads_resource_kind_check', oneOf(table.resourceKind, DOWNLOAD_RESOURCE_KINDS)),
    check('downloads_stage_check', sql`${table.stage} IS NULL OR ${oneOf(table.stage, DOWNLOAD_STAGES)}`),
    check(
      'downloads_queue_reason_check',
      sql`${table.queueReason} IS NULL OR ${oneOf(table.queueReason, HOSTED_QUEUE_REASONS)}`,
    ),
    // One live download per member and idempotency key: the conflict downloadsRepo.create relies on.
    uniqueIndex('downloads_user_idempotency_live_idx')
      .on(table.userId, table.idempotencyKey)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves a member's downloads, newest first.
    index('downloads_user_created_idx').on(table.userId, table.createdAt),
    // Serves the downloads in a status: reconciliation, paused downloads and the admin's filter.
    index('downloads_status_updated_idx').on(table.status, table.updatedAt),
    // Serves finding the downloads a hosted node ran when its session closes.
    index('downloads_downloader_node_idx').on(table.downloaderNodeId).where(sql`${table.downloaderNodeId} IS NOT NULL`),
    // Serves a request's downloads, newest first.
    index('downloads_request_created_idx')
      .on(table.requestId, table.createdAt)
      .where(sql`${table.requestId} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
)

/**
 * Where downloads run: a node the administrator joined, or the hosted downloader the cloud
 * attaches (ADR 0010, ADR 0014). `updated_at` is also the revision a change must name.
 */
export const downloaders = sqliteTable(
  'downloaders',
  {
    id: text('id').primaryKey(),
    description: text('description'),
    kind: text('kind', { enum: DOWNLOADER_KINDS }).notNull(),
    endpoint: text('endpoint').notNull(),
    credentialsJson: text('credentials_json').notNull().default('{}'),
    optionsJson: text('options_json').notNull().default('{}'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    healthStatus: text('health_status', { enum: HEALTH_STATUSES }).notNull().default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: integer('health_checked_at'),
    /** Health checks failed in a row; a passing check sets it back to zero. */
    failedCheckCount: integer('failed_check_count').notNull().default(0),
    /** The administrators were told about this run of failed checks. */
    isFailureAlerted: integer('is_failure_alerted', { mode: 'boolean' }).notNull().default(false),
    /** The hosted downloader's attachment at the cloud's hosted-download service. */
    attachmentId: text('attachment_id'),
    attachmentStatus: text('attachment_status', { enum: HOSTED_ATTACHMENT_STATUSES }),
    attachmentError: text('attachment_error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('downloaders_kind_check', oneOf(table.kind, DOWNLOADER_KINDS)),
    check('downloaders_health_status_check', oneOf(table.healthStatus, HEALTH_STATUSES)),
    check(
      'downloaders_attachment_status_check',
      sql`${table.attachmentStatus} IS NULL OR ${oneOf(table.attachmentStatus, HOSTED_ATTACHMENT_STATUSES)}`,
    ),
    // An instance has at most one live hosted downloader; the license sync creates it once.
    uniqueIndex('downloaders_hosted_kind_live_idx')
      .on(table.kind)
      .where(sql`${table.kind} = 'airkino_cloud' AND ${table.deletedAt} IS NULL`),
  ],
)

/**
 * Hosted-download traffic this instance metered, per UTC month (ADR 0010): the bytes the
 * hosted node downloaded and uploaded to storage, shown beside the account's allowance (ADR 0011).
 * A month's row is a counter that only grows, so it is never deleted.
 */
export const hostedDownloadUsage = sqliteTable('hosted_download_usage', {
  period: text('period').primaryKey(),
  downloadedBytes: integer('downloaded_bytes').notNull().default(0),
  uploadedBytes: integer('uploaded_bytes').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  deletedAt: integer('deleted_at'),
})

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

/** One-time codes a node joins a downloader with. Only the code's hash is kept. */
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

/**
 * One member's search of the indexers for releases, kept for an hour so its later pages and the
 * release a member picks from it read what the first page showed. `items_json` holds each
 * downloadable result with the id the API gave it.
 */
export const releaseSearches = sqliteTable(
  'release_searches',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The query and target searched for; a later page must ask the same. */
    querySignature: text('query_signature').notNull(),
    itemsJson: text('items_json').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves a member's live searches, which releaseSearchesRepo.get and findRelease read.
    index('release_searches_user_expires_live_idx')
      .on(table.userId, table.expiresAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves releaseSearchesRepo.purgeExpired.
    index('release_searches_expires_idx').on(table.expiresAt),
  ],
)

/**
 * Where releases are searched for. `priority` and `media_kinds_json` say how fulfilment uses it:
 * lower is searched first, and it is searched only for the media kinds listed. `updated_at` is
 * also the revision a change must name.
 */
export const indexers = sqliteTable(
  'indexers',
  {
    id: text('id').primaryKey(),
    description: text('description'),
    kind: text('kind', { enum: INDEXER_KINDS }).notNull(),
    endpoint: text('endpoint').notNull(),
    credentialsJson: text('credentials_json').notNull().default('{}'),
    optionsJson: text('options_json').notNull().default('{}'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    priority: integer('priority').notNull().default(1),
    // A JSON array of `video`, `music` and `book`; display-only, never filtered on.
    mediaKindsJson: text('media_kinds_json').notNull().default('["video","music","book"]'),
    healthStatus: text('health_status', { enum: HEALTH_STATUSES }).notNull().default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: integer('health_checked_at'),
    /** Health checks failed in a row; a passing check sets it back to zero. */
    failedCheckCount: integer('failed_check_count').notNull().default(0),
    /** The administrators were told about this run of failed checks. */
    isFailureAlerted: integer('is_failure_alerted', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('indexers_kind_check', oneOf(table.kind, INDEXER_KINDS)),
    check('indexers_health_status_check', oneOf(table.healthStatus, HEALTH_STATUSES)),
  ],
)

/** One health probe or fulfilment search of an indexer, kept for about a week and then purged. */
export const indexerChecks = sqliteTable(
  'indexer_checks',
  {
    id: text('id').primaryKey(),
    indexerId: text('indexer_id')
      .notNull()
      .references(() => indexers.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: INDEXER_CHECK_KINDS }).notNull(),
    checkedAt: integer('checked_at').notNull(),
    isOk: integer('is_ok', { mode: 'boolean' }).notNull(),
    latencyMs: integer('latency_ms').notNull(),
    resultCount: integer('result_count'),
    message: text('message'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('indexer_checks_kind_check', oneOf(table.kind, INDEXER_CHECK_KINDS)),
    // Serves the health history and the weekly stats of one indexer.
    index('indexer_checks_indexer_checked_idx').on(table.indexerId, table.checkedAt),
    // Serves pruning old checks.
    index('indexer_checks_checked_idx').on(table.checkedAt),
  ],
)

/**
 * The outside sources an administrator sets up on Admin › Metadata, one row each: the primary
 * catalogues (role `primary`, any number per provider), the add-ons and the subtitle sites (one
 * live row per provider). `connection` is a primary source's choice between AirMeta's mirror and
 * the provider itself; the others derive theirs from whether a key is stored.
 */
export const metadataSources = sqliteTable(
  'metadata_sources',
  {
    id: text('id').primaryKey(),
    provider: text('provider', { enum: METADATA_SOURCE_PROVIDERS }).notNull(),
    role: text('role', { enum: METADATA_SOURCE_ROLES }).notNull(),
    connection: text('connection', { enum: MEDIA_SOURCE_CONNECTIONS }),
    description: text('description'),
    /** The provider's API key or account, sealed with the credentials secret. */
    credentialsEncrypted: text('credentials_encrypted'),
    /** Shown or passed on, never filtered by: a primary source's `language`, OpenSubtitles' `username`. */
    options: text('options', { mode: 'json' }).$type<Record<string, string>>().notNull(),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull(),
    healthStatus: text('health_status', { enum: METADATA_SOURCE_HEALTH_STATUSES }).notNull().default('unknown'),
    healthMessage: text('health_message'),
    healthCheckedAt: integer('health_checked_at'),
    /** When a source that ran out of quota may be called again. */
    healthRetryAt: integer('health_retry_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('metadata_sources_provider_check', oneOf(table.provider, METADATA_SOURCE_PROVIDERS)),
    check('metadata_sources_role_check', oneOf(table.role, METADATA_SOURCE_ROLES)),
    check(
      'metadata_sources_connection_check',
      sql`(${table.role} = 'primary') = (${table.connection} IS NOT NULL) AND (${table.connection} IS NULL OR ${oneOf(table.connection, MEDIA_SOURCE_CONNECTIONS)})`,
    ),
    check('metadata_sources_health_status_check', oneOf(table.healthStatus, METADATA_SOURCE_HEALTH_STATUSES)),
    // Enforces one live row per add-on and per subtitle site, and serves reading them by role.
    uniqueIndex('metadata_sources_single_live_idx')
      .on(table.role, table.provider)
      .where(sql`${table.role} <> 'primary' AND ${table.deletedAt} IS NULL`),
    // Serves listing the primary sources oldest first and finding the enabled one of a provider.
    index('metadata_sources_primary_live_idx')
      .on(table.provider, table.createdAt)
      .where(sql`${table.role} = 'primary' AND ${table.deletedAt} IS NULL`),
  ],
)

/**
 * A member's account at an outside service (a music platform, Douban, Trakt) that Airkino reads
 * their lists and playlists from. `kind` names the connector in the registry of connectors.
 * `updated_at` is also the revision a change must name.
 */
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
    status: text('status', { enum: CONNECTOR_STATUSES }).notNull().default('connected'),
    isEnabled: integer('is_enabled', { mode: 'boolean' }).notNull().default(true),
    lastSyncedAt: integer('last_synced_at'),
    lastError: text('last_error'),
    lastResultJson: text('last_result_json'),
    /** A music connector's playlists on its service, as the last sync read them. */
    playlists: text('playlists', { mode: 'json' }).$type<ConnectorPlaylist[]>().notNull().default(sql`'[]'`),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('connectors_status_check', oneOf(table.status, CONNECTOR_STATUSES)),
    // A member has one live connector of a kind; serves connectorsRepo.findByKind and list.
    uniqueIndex('connectors_user_kind_live_idx').on(table.userId, table.kind).where(sql`${table.deletedAt} IS NULL`),
    // Serves connectorsRepo.listEnabled, the connectors the sync reads.
    index('connectors_enabled_live_idx')
      .on(table.isEnabled)
      .where(sql`${table.isEnabled} = 1 AND ${table.deletedAt} IS NULL`),
  ],
)

/**
 * One sign-in to an outside service in progress: the challenge shown and the state carried
 * between its steps. `kind` names the connector and `method` the sign-in mode it offers. It is
 * read only by its id.
 */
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
    responseSubmittedAt: integer('response_submitted_at'),
    status: text('status', { enum: CONNECTOR_LOGIN_STATUSES }).notNull().default('pending'),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('connector_login_attempts_purpose_check', oneOf(table.purpose, CONNECTOR_LOGIN_PURPOSES)),
    check('connector_login_attempts_status_check', oneOf(table.status, CONNECTOR_LOGIN_STATUSES)),
    // Serves the user_id foreign key.
    index('connector_login_attempts_user_idx').on(table.userId),
  ],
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
    check('music_sources_status_check', oneOf(table.status, MUSIC_SOURCE_STATUSES)),
  ],
)

/**
 * Whether a music source's account can fetch a song in full: a cache of the service's answer,
 * checked again after a few hours, shared by every member. Removing a source purges its rows.
 */
export const musicSourceAvailability = sqliteTable(
  'music_source_availability',
  {
    id: text('id').primaryKey(),
    musicSourceId: text('music_source_id')
      .notNull()
      .references(() => musicSources.id, { onDelete: 'cascade' }),
    // The song's item: a connector song's, or an album track's.
    itemId: text('item_id')
      .notNull()
      .references(() => jfMediaItems.id, { onDelete: 'cascade' }),
    status: text('status', { enum: MUSIC_DOWNLOAD_STATUSES }).notNull(),
    reason: text('reason', { enum: MUSIC_AVAILABILITY_REASONS }),
    providerCode: text('provider_code'),
    providerDetailsJson: text('provider_details_json').notNull().default('{}'),
    checkedAt: integer('checked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('music_source_availability_status_check', oneOf(table.status, MUSIC_DOWNLOAD_STATUSES)),
    check(
      'music_source_availability_reason_check',
      sql`${table.reason} IS NULL OR ${oneOf(table.reason, MUSIC_AVAILABILITY_REASONS)}`,
    ),
    // Serves a song's answer for a source, and the upsert of a check.
    uniqueIndex('music_source_availability_source_item_idx').on(table.musicSourceId, table.itemId),
    // Serves the item_id foreign key.
    index('music_source_availability_item_idx').on(table.itemId),
  ],
)

/**
 * What MusicBrainz says a connector's song is: its recording and the album it is filed under, or
 * neither when MusicBrainz did not know it at `checked_at`. A song with no row was never looked up.
 */
export const songMatches = sqliteTable(
  'song_matches',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => jfMediaItems.id, { onDelete: 'cascade' }),
    /** `musicbrainz:recording:<mbid>`; null when MusicBrainz did not know the song. */
    recordingKey: text('recording_key'),
    /** `musicbrainz:release-group:<mbid>`; null when MusicBrainz did not know the song. */
    albumKey: text('album_key'),
    checkedAt: integer('checked_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // Serves a song's match, and the upsert of a lookup.
    uniqueIndex('song_matches_item_live_idx').on(table.itemId).where(sql`${table.deletedAt} IS NULL`),
    // Serves the songs MusicBrainz did not know, due to be looked up again.
    index('song_matches_not_found_idx')
      .on(table.checkedAt)
      .where(sql`${table.recordingKey} IS NULL AND ${table.deletedAt} IS NULL`),
  ],
)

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
    /** Checks that found it nearly full, in a row; a passing check sets it back to zero. */
    failedCheckCount: integer('failed_check_count').notNull().default(0),
    /** The administrators were told about this run of failed checks. */
    isFailureAlerted: integer('is_failure_alerted', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('storages_kind_check', oneOf(table.kind, STORAGE_KINDS)),
    check('storages_health_status_check', oneOf(table.healthStatus, HEALTH_STATUSES)),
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
    // When the library backfill may next try to file this completed upload, after an attempt
    // that filed nothing; null when it never tried.
    filingRetryAt: integer('filing_retry_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('download_uploads_status_check', oneOf(table.status, DOWNLOAD_UPLOAD_STATUSES)),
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
    // The item asked for (ADR 0024): a film, a season, an album, a song, a book's ebook or its
    // audiobook. A request for a book's ebook asks for the book whole, in each format found.
    itemId: text('item_id')
      .notNull()
      .references(() => jfMediaItems.id, { onDelete: 'cascade' }),
    status: text('status', { enum: REQUEST_STATUSES }).notNull(),
    rejectionReason: text('rejection_reason'),
    // The follow that requested it (ADR 0022); ending the follow withdraws it while it is not downloading.
    subscriptionId: text('subscription_id').references(() => subscriptions.id, { onDelete: 'set null' }),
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
    // A season request: the air date (YYYY-MM-DD) of its next episode, when TMDB knows it.
    nextAirDate: text('next_air_date'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('requests_status_check', oneOf(table.status, REQUEST_STATUSES)),
    check(
      'requests_fulfilment_check',
      sql`${table.fulfilment} IS NULL OR ${oneOf(table.fulfilment, REQUEST_FULFILMENT_STATES)}`,
    ),
    // Enforces one open (pending or approved) request per item, whoever made it (ADR 0022, ADR 0024).
    uniqueIndex('requests_item_open_idx')
      .on(table.itemId)
      .where(sql`${table.status} IN ('pending', 'approved') AND ${table.deletedAt} IS NULL`),
    // Serves withdrawing a follow's requests when it ends.
    index('requests_subscription_idx').on(table.subscriptionId).where(sql`${table.subscriptionId} IS NOT NULL`),
    // Serves requestsRepo.list for one requester, newest first.
    index('requests_requester_created_live_idx')
      .on(table.requestedByUserId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves requestsRepo.list across every requester, newest first.
    index('requests_created_live_idx').on(table.createdAt).where(sql`${table.deletedAt} IS NULL`),
    // Serves the scheduled search of requests that wait for a release.
    index('requests_next_search_live_idx')
      .on(table.nextSearchAt)
      .where(sql`${table.nextSearchAt} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
)

// ─── Subtitles (Admin › Metadata › Subtitles) ───────────────────────────────

// Subtitles Airkino fetched or translated for an indexed video. Their text lives here; the
// built-in Jellyfin server lists them through jf_media_subtitles rows under a virtual storage.
export const fetchedSubtitles = sqliteTable(
  'fetched_subtitles',
  {
    id: text('id').primaryKey(),
    // The video file of the library it is for.
    fileId: text('file_id')
      .notNull()
      .references(() => jfMediaFiles.id, { onDelete: 'cascade' }),
    language: text('language', { enum: SUBTITLE_LANGUAGES }).notNull(),
    isBilingual: integer('is_bilingual', { mode: 'boolean' }).notNull().default(false),
    origin: text('origin', { enum: SUBTITLE_ORIGINS }).notNull(),
    /** The site's own id for the subtitle, so it is not fetched twice. */
    sourceRef: text('source_ref'),
    releaseName: text('release_name'),
    format: text('format', { enum: SUBTITLE_FORMATS }).notNull(),
    content: text('content').notNull(),
    /** How the timings were fitted to the video: the scale and the shift (ms) applied. */
    syncScale: real('sync_scale'),
    syncOffsetMs: integer('sync_offset_ms'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('fetched_subtitles_language_check', oneOf(table.language, SUBTITLE_LANGUAGES)),
    check('fetched_subtitles_origin_check', oneOf(table.origin, SUBTITLE_ORIGINS)),
    check('fetched_subtitles_format_check', oneOf(table.format, SUBTITLE_FORMATS)),
    // Serves fetchedSubtitlesRepo.listForFile and the file_id foreign key.
    index('fetched_subtitles_file_idx').on(table.fileId),
    // Serves fetchedSubtitlesRepo.countSince over machine translations.
    index('fetched_subtitles_origin_created_idx').on(table.origin, table.createdAt),
  ],
)

// Where the search for a library video's Chinese subtitle stands, one row per video file.
export const subtitleSearches = sqliteTable(
  'subtitle_searches',
  {
    id: text('id').primaryKey(),
    fileId: text('file_id')
      .notNull()
      .references(() => jfMediaFiles.id, { onDelete: 'cascade' }),
    /** found: a Chinese subtitle exists; missing: still looked for, or no longer once nextSearchAt is null. */
    status: text('status', { enum: SUBTITLE_SEARCH_STATUSES }).notNull(),
    /** found only: where the Chinese subtitle is. */
    foundIn: text('found_in', { enum: SUBTITLE_FOUND_IN }),
    attempts: integer('attempts').notNull().default(0),
    firstSearchedAt: integer('first_searched_at').notNull(),
    lastSearchedAt: integer('last_searched_at').notNull(),
    nextSearchAt: integer('next_search_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('subtitle_searches_status_check', oneOf(table.status, SUBTITLE_SEARCH_STATUSES)),
    check(
      'subtitle_searches_found_in_check',
      sql`${table.foundIn} IS NULL OR ${oneOf(table.foundIn, SUBTITLE_FOUND_IN)}`,
    ),
    // One search per live video file; serves the upsert fetchedSubtitlesRepo.saveSearch makes.
    uniqueIndex('subtitle_searches_file_live_idx').on(table.fileId).where(sql`${table.deletedAt} IS NULL`),
    // Serves fetchedSubtitlesRepo.listDue.
    index('subtitle_searches_due_idx')
      .on(table.nextSearchAt)
      .where(sql`${table.nextSearchAt} IS NOT NULL AND ${table.deletedAt} IS NULL`),
  ],
)

/**
 * The credentials a member gives a client that cannot use their session: a password they create
 * to sign in to the built-in Jellyfin server from a Jellyfin client, and their Stremio addon token.
 */
export const appPasswords = sqliteTable(
  'app_passwords',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: APP_PASSWORD_KINDS }).notNull().default('jellyfin'),
    name: text('name').notNull(),
    // SHA-256 of the secret. A Jellyfin password is shown once and never stored; a Stremio token
    // is derived from the row id with a server secret, so it can be shown again.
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
    // A member has one Stremio token; serves appPasswordsRepo.getToken.
    uniqueIndex('app_passwords_user_stremio_live_idx')
      .on(table.userId)
      .where(sql`${table.kind} = 'stremio' AND ${table.deletedAt} IS NULL`),
    check('app_passwords_kind_check', oneOf(table.kind, APP_PASSWORD_KINDS)),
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

// Video files a storage scan could not identify, one row per stored file (G19). A later scan
// refreshes an unidentified row but never offers a skipped or matched file again.
export const unidentifiedFiles = sqliteTable(
  'unidentified_files',
  {
    id: text('id').primaryKey(),
    // The storage scan (a job) that last found the file unidentified.
    scanId: text('scan_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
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
    reason: text('reason', { enum: STORAGE_SCAN_FILE_REASONS }).notNull(),
    error: text('error'),
    guessTitle: text('guess_title').notNull(),
    guessYear: integer('guess_year'),
    guessSeason: integer('guess_season'),
    guessEpisode: integer('guess_episode'),
    // Whether a TMDB search for the guessed title found a likely match when the scan recorded it.
    isGuessed: integer('is_guessed', { mode: 'boolean' }).notNull().default(false),
    // What the storage reports about the video (StoredFileMedia as JSON), when it reports anything.
    mediaJson: text('media_json'),
    matchKind: text('match_kind', { enum: STORAGE_SCAN_MATCH_KINDS }),
    matchTmdbId: integer('match_tmdb_id'),
    matchSeason: integer('match_season'),
    matchEpisode: integer('match_episode'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('unidentified_files_status_check', oneOf(table.status, STORAGE_SCAN_FILE_STATUSES)),
    check('unidentified_files_reason_check', oneOf(table.reason, STORAGE_SCAN_FILE_REASONS)),
    check('unidentified_files_collection_type_check', oneOf(table.collectionType, STORAGE_SCAN_COLLECTION_TYPES)),
    check(
      'unidentified_files_match_kind_check',
      sql`${table.matchKind} IS NULL OR ${oneOf(table.matchKind, STORAGE_SCAN_MATCH_KINDS)}`,
    ),
    // One live row per stored file; serves the upsert a scan makes.
    uniqueIndex('unidentified_files_object_live_idx')
      .on(table.storageId, table.objectKey)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves unidentifiedFilesRepo.list, by status, oldest found first.
    index('unidentified_files_status_live_idx')
      .on(table.status, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves the scan_id foreign key.
    index('unidentified_files_scan_idx').on(table.scanId),
  ],
)

// The built-in Jellyfin server's own tables (jf_ prefix), owned by @tftt/airfin-core and kept
// in its schema: the catalog of items and files, and each member's state on them. Live TV is
// off, so its tables are not created. They are re-exported here so drizzle-kit generates their
// migrations, and so Airkino's own tables can reference them.
export {
  jfCustomListItems,
  jfCustomLists,
  jfLibraries,
  jfMediaFiles,
  jfMediaItemExternalIds,
  jfMediaItems,
  jfMediaSubtitles,
  jfPlaybackHistory,
  jfPlugins,
  jfUserPlayback,
  jfUserPreferences,
}

export type User = typeof user.$inferSelect
export type RequestRow = typeof requests.$inferSelect
export type StorageRow = typeof storages.$inferSelect
export type NewStorageRow = typeof storages.$inferInsert
export type DownloadUploadRow = typeof downloadUploads.$inferSelect
export type NewDownloadUploadRow = typeof downloadUploads.$inferInsert
export type Downloader = typeof downloaders.$inferSelect
export type DownloaderNode = typeof downloaderNodes.$inferSelect
export type NewDownloader = typeof downloaders.$inferInsert
export type Indexer = typeof indexers.$inferSelect
export type IndexerCheckRow = typeof indexerChecks.$inferSelect
export type NewIndexer = typeof indexers.$inferInsert
export type Connector = typeof connectors.$inferSelect
export type ConnectorLoginAttempt = typeof connectorLoginAttempts.$inferSelect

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
    lastSentAt: integer('last_sent_at'),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // A member has one live channel; serves notificationsRepo.getMemberChannel and the user_id foreign key.
    uniqueIndex('notification_channels_user_live_idx').on(table.userId).where(sql`${table.deletedAt} IS NULL`),
    check('notification_channels_kind_check', oneOf(table.kind, NOTIFICATION_CHANNEL_KINDS)),
    check('notification_channels_language_check', oneOf(table.language, NOTIFICATION_LANGUAGES)),
  ],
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
    status: text('status', { enum: NOTIFICATION_DELIVERY_STATUSES }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    deliverAfter: integer('deliver_after').notNull(),
    sentAt: integer('sent_at'),
    error: text('error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('notification_deliveries_status_check', oneOf(table.status, NOTIFICATION_DELIVERY_STATUSES)),
    check('notification_deliveries_event_check', oneOf(table.event, NOTIFICATION_EVENTS)),
    // Serves notificationsRepo.findWaitingGroup, the delivery a new episode joins, and the channel_id foreign key.
    index('notification_deliveries_group_idx').on(table.channelId, table.groupKey, table.status),
    // Serves notificationsRepo.listDueDeliveries.
    index('notification_deliveries_due_idx').on(table.status, table.deliverAfter),
    // Serves notificationsRepo.countSentSince.
    index('notification_deliveries_sent_idx').on(table.status, table.sentAt),
  ],
)

// Each member's inbox: every notification that concerns them (ADR 0026), whatever channels they
// bound. The payload is rendered when it is read, in the reader's language; new episodes of one
// season update one unread message under its group key. Kept 90 days, at most 500 per member.
export const inboxMessages = sqliteTable(
  'inbox_messages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    event: text('event', { enum: NOTIFICATION_EVENTS }).notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    link: text('link'),
    groupKey: text('group_key'),
    readAt: integer('read_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('inbox_messages_event_check', oneOf(table.event, NOTIFICATION_EVENTS)),
    // Serves inboxRepo.list (newest first by id, a UUIDv7) and the user_id foreign key.
    index('inbox_messages_user_idx').on(table.userId, table.id),
    // Serves inboxRepo.countUnread, markAllRead and findUnreadGroup.
    index('inbox_messages_unread_idx').on(table.userId, table.readAt, table.groupKey),
    // Serves inboxRepo.purge by age.
    index('inbox_messages_created_idx').on(table.createdAt),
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
      .references(() => jfMediaFiles.id, { onDelete: 'cascade' }),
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
    check('book_annotations_color_check', oneOf(table.color, BOOK_ANNOTATION_COLORS)),
    // Serves the reader's list of the member's live annotations in one file.
    index('book_annotations_user_file_live_idx').on(table.userId, table.fileId).where(sql`${table.deletedAt} IS NULL`),
  ],
)
export type BookAnnotationRow = typeof bookAnnotations.$inferSelect

/**
 * A member's standing instruction over a source of works (ADR 0024): a followed artist, author or
 * series, an outside list, a synced playlist or a connected account's lists. Each check reads the
 * source and marks, tells of or requests the works new to it; `subscription_items` records them.
 * Removing one tombstones it with what it handled.
 */
export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    source: text('source', { enum: SUBSCRIPTION_SOURCES }).notNull(),
    // The source by its key: a followed subject's media key, a list's `<provider>:<id>`, a
    // playlist's id on its service, a connected account's kind.
    sourceKey: text('source_key').notNull(),
    // The followed artist, author or series, as the catalog shows it.
    itemId: text('item_id').references(() => jfMediaItems.id, { onDelete: 'set null' }),
    // A synced playlist's or a connected account's connector.
    connectorId: text('connector_id').references(() => connectors.id, { onDelete: 'cascade' }),
    // A synced playlist's list of the member's, whose entries are its songs.
    listId: text('list_id').references(() => jfCustomLists.id, { onDelete: 'cascade' }),
    action: text('action', { enum: SUBSCRIPTION_ACTIONS }).notNull(),
    // A requesting artist or author follow: the works out from the day of the follow (`new`), or every one.
    scope: text('scope', { enum: SUBSCRIPTION_SCOPES }),
    // An author follow: the formats each book is got in.
    bookFormats: text('book_formats', { enum: AUTHOR_FOLLOW_FORMATS }),
    // An outside list: its name as last read, its address and how often it is read.
    title: text('title'),
    url: text('url'),
    frequency: text('frequency', { enum: IMPORT_LIST_FREQUENCIES }),
    // New works since the member last looked.
    newCount: integer('new_count').notNull().default(0),
    // What the last check found, and why it failed when it did.
    lastResult: text('last_result', { mode: 'json' }).$type<SubscriptionCheckResult>(),
    lastError: text('last_error'),
    // When the check reads the source next; null for a source read when its connector syncs.
    nextCheckAt: integer('next_check_at'),
    checkedAt: integer('checked_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('subscriptions_source_check', oneOf(table.source, SUBSCRIPTION_SOURCES)),
    check('subscriptions_action_check', oneOf(table.action, SUBSCRIPTION_ACTIONS)),
    check('subscriptions_scope_check', sql`${table.scope} IS NULL OR ${oneOf(table.scope, SUBSCRIPTION_SCOPES)}`),
    check(
      'subscriptions_book_formats_check',
      sql`${table.bookFormats} IS NULL OR ${oneOf(table.bookFormats, AUTHOR_FOLLOW_FORMATS)}`,
    ),
    check(
      'subscriptions_frequency_check',
      sql`${table.frequency} IS NULL OR ${oneOf(table.frequency, IMPORT_LIST_FREQUENCIES)}`,
    ),
    // One live subscription per member and source; serves subscriptionsRepo.find and listForUser.
    uniqueIndex('subscriptions_user_source_live_idx')
      .on(table.userId, table.source, table.sourceKey)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves subscriptionsRepo.listLive, a source's live subscriptions oldest first.
    index('subscriptions_source_created_live_idx')
      .on(table.source, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves subscriptionsRepo.listDue, the check's due subscriptions, oldest first.
    index('subscriptions_next_check_live_idx')
      .on(table.nextCheckAt)
      .where(sql`${table.nextCheckAt} IS NOT NULL AND ${table.deletedAt} IS NULL`),
    // Serves subscriptionsRepo.listForConnector and the connector_id foreign key.
    index('subscriptions_connector_idx').on(table.connectorId).where(sql`${table.connectorId} IS NOT NULL`),
    // Serves subscriptionsRepo.findByList and the list_id foreign key.
    index('subscriptions_list_idx').on(table.listId).where(sql`${table.listId} IS NOT NULL`),
    // Serves subscriptionsRepo.keptItems over followed subjects and the item_id foreign key.
    index('subscriptions_item_idx').on(table.itemId).where(sql`${table.itemId} IS NOT NULL`),
  ],
)
export type SubscriptionRow = typeof subscriptions.$inferSelect

/**
 * The works a subscription has handled, so no check marks, tells of or requests one twice.
 * `created_at` is when the subscription first saw the work. A work its source no longer lists is
 * tombstoned, so it is new again if it comes back.
 */
export const subscriptionItems = sqliteTable(
  'subscription_items',
  {
    id: text('id').primaryKey(),
    subscriptionId: text('subscription_id')
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    itemId: text('item_id')
      .notNull()
      .references(() => jfMediaItems.id, { onDelete: 'cascade' }),
    state: text('state', { enum: SUBSCRIPTION_ITEM_STATES }).notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    check('subscription_items_state_check', oneOf(table.state, SUBSCRIPTION_ITEM_STATES)),
    // One live row per subscription and work; serves subscriptionsRepo.items and the upsert of recordItems.
    uniqueIndex('subscription_items_subscription_item_live_idx')
      .on(table.subscriptionId, table.itemId)
      .where(sql`${table.deletedAt} IS NULL`),
    // Serves subscriptionsRepo.keptItems over handled works and the item_id foreign key.
    index('subscription_items_item_idx').on(table.itemId),
  ],
)
