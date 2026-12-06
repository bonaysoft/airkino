import type { JobKind, JobStatus } from '@shared/jobs'
import type { SiteSettingKey, SiteSettingValues } from '@shared/settings'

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

/** Short claims on a key, each held until it expires or its owner releases it. */
export interface Leases {
  /** Claims the key until `expiresAt` unless a claim that has not expired holds it. */
  acquire(key: string, owner: string, now: number, expiresAt: number): Promise<boolean>
  /** Ends the claim `owner` holds on the key. */
  release(key: string, owner: string, now: number): Promise<void>
  /** Removes the claims that expired before `expiredBefore`. */
  purgeExpired(expiredBefore: number): Promise<number>
}
