import type { EditionLimit } from '@shared/editions'
import type { JobKind, JobStatus } from '@shared/jobs'
import type {
  CloudAccount,
  CloudLicense,
  CloudLinks,
  CloudRegistrationKey,
  CloudService,
  SiteSettingKey,
  SiteSettingValues,
} from '@shared/settings'
import type { HostedAttachment, HostedQueueReason, HostedRefusal, LiveEvent } from '@shared/types'

/** A site setting as stored: its JSON in `value`, or sealed in `valueEncrypted` for a secret. */
export interface SiteSettingRow {
  key: SiteSettingKey
  value: string | null
  valueEncrypted: string | null
}

export interface SiteSettingsRepo {
  /** The rows of these keys that hold a value. */
  getMany(keys: readonly SiteSettingKey[]): Promise<SiteSettingRow[]>
  put(row: SiteSettingRow, now: number): Promise<void>
  /** Stores the row unless the key holds a value already, and returns the row the key holds. */
  putIfAbsent(row: SiteSettingRow, now: number): Promise<SiteSettingRow>
  /** Stores a number unless the key already holds one at least as large. */
  raise(key: SiteSettingKey, value: number, now: number): Promise<void>
  /** Clears the keys; their rows stay as tombstones. */
  delete(keys: readonly SiteSettingKey[], now: number): Promise<void>
}

/** Encrypts credentials at rest (with the credentials secret) and decrypts them to use. */
export interface SecretSealer {
  seal(value: unknown): Promise<string>
  open(envelope: string): Promise<unknown>
}

type NumericSiteSettingKey = {
  [K in SiteSettingKey]: SiteSettingValues[K] extends number ? K : never
}[SiteSettingKey]

/**
 * The site's settings, each read and written as the type shared/settings.ts gives its key. A
 * secret setting is sealed on the way in and opened on the way out.
 */
export interface SiteSettings {
  /** The setting's value, or null when it is not set. */
  get<K extends SiteSettingKey>(key: K): Promise<SiteSettingValues[K] | null>
  /** The values of these keys in one read; a key that is not set is left out. */
  getMany<K extends SiteSettingKey>(keys: readonly K[]): Promise<Partial<Pick<SiteSettingValues, K>>>
  set<K extends SiteSettingKey>(key: K, value: SiteSettingValues[K], now: number): Promise<void>
  /** Sets the value unless the key has one already, and returns the value the key holds. */
  getOrInsert<K extends SiteSettingKey>(key: K, value: SiteSettingValues[K], now: number): Promise<SiteSettingValues[K]>
  /** Sets a number unless the key already holds one at least as large, in one write. */
  raise(key: NumericSiteSettingKey, value: number, now: number): Promise<void>
  delete(keys: readonly SiteSettingKey[], now: number): Promise<void>
}

/**
 * One queued or leased run. `payload`, `progress` and `result` are JSON whose shape the job's
 * kind defines; the code that owns a kind names them through the type parameters.
 */
export interface Job<Payload = unknown, Progress = unknown, Result = unknown> {
  id: string
  kind: JobKind
  /** At most one unfinished job of a kind holds a key. */
  dedupeKey: string | null
  payload: Payload
  /** Where a run in several passes has got to. */
  progress: Progress | null
  status: JobStatus
  /** Starts since the job last moved on. */
  attempts: number
  /** A queued job is not started before this instant. */
  runAfter: number
  leaseOwner: string | null
  leaseExpiresAt: number | null
  result: Result | null
  error: string | null
  requestedByUserId: string | null
  startedAt: number | null
  finishedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface JobsRepo {
  /** Stores the job unless an unfinished job of its kind holds its key; tells whether it did. */
  insert(job: Job): Promise<boolean>
  get(id: string): Promise<Job | null>
  /** A kind's jobs, newest first. */
  list(input: { kind: JobKind; page: number; pageSize: number }): Promise<{ items: Job[]; total: number }>
  /** The latest `limit` jobs that held each key, newest first within a key. */
  listRecentByKeys(kind: JobKind, keys: readonly string[], limit: number): Promise<Job[]>
  /** A kind's queued and running jobs, oldest first. */
  listUnfinished(kind: JobKind, limit: number): Promise<Job[]>
  /**
   * Starts the job for `owner` when it is queued and due, or running under a lease that expired.
   * Returns the job as started, or null when it cannot be started now.
   */
  claim(id: string, owner: string, now: number, leaseExpiresAt: number): Promise<Job | null>
  /** The writes below apply only while `owner` holds the job; false or null says it no longer does. */
  renew(id: string, owner: string, now: number, leaseExpiresAt: number): Promise<boolean>
  /** Puts the job back in the queue. `progress`, where given, replaces what is stored. */
  requeue(
    id: string,
    owner: string,
    patch: { runAfter: number; resetAttempts: boolean; progress?: unknown; now: number },
  ): Promise<Job | null>
  finish(
    id: string,
    owner: string,
    patch: { status: 'succeeded' | 'failed'; progress?: unknown; result: unknown; error: string | null; now: number },
  ): Promise<Job | null>
  /** Fails a job nobody started; false when it is no longer queued. */
  failQueued(id: string, error: string, now: number): Promise<boolean>
  /** Removes for good the finished jobs of these kinds created before `createdBefore`. */
  purgeFinished(kinds: readonly JobKind[], createdBefore: number): Promise<number>
}

/** Wakes the queue consumer for a job, after `delaySeconds` when given. */
export interface JobQueue {
  send(jobId: string, delaySeconds?: number): Promise<void>
}

/** The ids an event carries, as JSON: a subscriber retried from `jobs` reads them back. */
export type EventPayload = Readonly<Record<string, string | number | boolean | null | readonly (string | number)[]>>

/** Something that happened, by its past-tense name, with the ids needed to act on it (ADR 0025). */
export interface DomainEvent<Payload extends EventPayload = EventPayload> {
  readonly name: string
  readonly payload: Payload
}

/**
 * Tells the modules a module does not use what happened. `publish` runs the event's subscribers,
 * in the order `composition.ts` lists them, after the publisher's write; a subscriber that fails
 * is retried from `jobs` and never fails the publisher.
 */
export interface Events {
  publish(event: DomainEvent): Promise<void>
}

/** Short claims on a key, each held until it expires or its owner releases it. */
export interface Leases {
  /** Claims the key until `expiresAt` unless a claim that has not expired holds it. */
  acquire(key: string, owner: string, now: number, expiresAt: number): Promise<boolean>
  /** Ends the claim `owner` holds on the key. */
  release(key: string, owner: string, now: number): Promise<void>
  /** Removes the claims that expired before `expiredBefore`. */
  purgeExpired(expiredBefore: number): Promise<number>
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

/**
 * What counts against Community's limits (ADR 0010). The things counted belong to later modules,
 * so whoever asks the platform about a limit passes it this.
 */
export interface EditionUsage {
  /** The names of what counts against the limit, one per counted item. */
  counted(limit: EditionLimit): Promise<string[]>
}

/** Hosted-download traffic this instance metered, per UTC month (ADR 0010). */
export interface HostedUsageRecord {
  period: string
  downloadedBytes: number
  uploadedBytes: number
}

/** Reads the metered months; acquisition, which meters them, keeps them. */
export interface HostedUsageReader {
  get(period: string): Promise<HostedUsageRecord>
}

/** Asks the cloud to attach nodes to the hosted downloader, with a join code while none is bound. */
export type HostedAttach = (input: { downloaderId: string; joinCode?: string }) => Promise<HostedAttachment>

/**
 * The hosted downloader a license sync provisions or ends (ADR 0011, ADR 0014). Acquisition owns
 * the downloader, so whoever syncs the license passes the platform this.
 */
/** The enabled downloaders in routing order, which acquisition keeps and `composition.ts` passes in. */
export interface DownloaderRouting {
  /** The downloaders ordered by Admin › Instance's `order`, with those it does not list after it. */
  ordered(order: readonly string[]): Promise<Array<{ id: string }>>
}

export interface HostedDownloads {
  /** Makes sure the hosted downloader exists and is enabled, then attaches nodes to it through `attach`. */
  provision(attach: HostedAttach, now: number): Promise<void>
  /** Disables the hosted downloader and fails its unfinished downloads. */
  end(now: number): Promise<void>
}

/** The one LiveHub every browser connects to. */
export const LIVE_HUB_NAME = 'live'

/** Who a live event goes to: every signed-in member, or administrators only. */
export type LiveAudience = 'members' | 'admins'

/** Pushes events to the browsers connected to `GET /api/live`. */
export interface LiveEventsGateway {
  /** Sends the event to the audience's open connections; returns how many there were. */
  publish(event: LiveEvent, audience: LiveAudience): Promise<{ listeners: number }>
}

/** What the platform module gives the rest of the server. */
export interface Platform {
  siteSettings: SiteSettings
  siteSettingsRepo: SiteSettingsRepo
  secretSealer: SecretSealer
  jobsRepo: JobsRepo
  jobQueue: JobQueue
  leases: Leases
}
