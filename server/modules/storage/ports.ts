// What the storage module needs and gives: storages, their gateways, and opening a stored file.
import type { FailureStreaks } from '@server/kernel/health'
import type { Leases, SiteSettings } from '@server/modules/platform'
import type { HealthStatus } from '@shared/types/common'
import type {
  DownloadUploadPartGrant,
  StorageCredentialsInput,
  StorageKind,
  StorageScanFileMedia,
} from '@shared/types/storage'

export interface StorageOptions {
  forcePathStyle: boolean
}

export interface StorageConfig {
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  credentials: StorageCredentialsInput
  options: StorageOptions
  /** The OAuth session of a storage whose refresh token rotates on every use (ZPan). */
  session?: StorageSession
}

/** Hands out a storage's current access token, refreshing it, and saving the rotated refresh token, as needed. */
export interface StorageSession {
  accessToken(): Promise<string>
  /** Forgets the cached access token, such as after the storage refused it. */
  invalidate(): void
}

/** The OAuth client Airkino registered with one ZPan. */
export interface ZpanOAuthClient {
  clientId: string
  clientSecret: string
}

export interface ZpanTokens {
  accessToken: string
  refreshToken: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** ZPan as an OAuth 2.0 authorization server: a standard confidential client with PKCE (saltbo/zpan#891). */
export interface ZpanOAuth {
  /** Registers Airkino as a client of the ZPan at `endpoint` (RFC 7591). */
  register(endpoint: string, redirectUri: string): Promise<ZpanOAuthClient>
  /** Where to send the user to approve the client for one ZPan workspace. */
  authorizationUrl(
    endpoint: string,
    input: { client: ZpanOAuthClient; redirectUri: string; state: string; codeChallenge: string },
  ): Promise<string>
  redeemCode(
    endpoint: string,
    input: { client: ZpanOAuthClient; code: string; redirectUri: string; codeVerifier: string },
  ): Promise<ZpanTokens>
  /** Throws ZpanGrantError when ZPan no longer honours the refresh token. */
  refresh(endpoint: string, input: { client: ZpanOAuthClient; refreshToken: string }): Promise<ZpanTokens>
}

/** ZPan could not be reached, or answered in a way Airkino cannot use; the message says which. */
export class ZpanOAuthError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanOAuthError'
  }
}

/** ZPan refused the grant: the user revoked it, or it expired; the storage has to be authorized again. */
export class ZpanGrantError extends ZpanOAuthError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ZpanGrantError'
  }
}

export interface StorageRecord {
  id: string
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  credentialsEncrypted: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
  healthStatus: HealthStatus
  healthMessage: string | null
  healthCheckedAt: number | null
  createdAt: number
  updatedAt: number
  deletedAt: number | null
}

export interface StorageHealthPatch {
  status: 'online' | 'offline'
  message: string
  checkedAt: number
}

export interface CreateStorageRecordInput {
  id: string
  name: string
  kind: StorageKind
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  credentialsEncrypted: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
  createdAt: number
  updatedAt: number
}

export interface UpdateStorageRecordInput {
  name: string
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  /** Absent keeps the stored credentials, so an edit never undoes a refresh token rotated meanwhile. */
  credentialsEncrypted?: string
  options: StorageOptions
  isDefault: boolean
  isEnabled: boolean
}

/** Storages are instance-wide; at most one live storage is the default. */
export interface StoragesRepo extends FailureStreaks {
  list(input: { page: number; pageSize: number }): Promise<{ items: StorageRecord[]; total: number }>
  listEnabled(): Promise<StorageRecord[]>
  get(id: string): Promise<StorageRecord | null>
  getEnabled(id: string): Promise<StorageRecord | null>
  getDefault(): Promise<StorageRecord | null>
  create(record: CreateStorageRecordInput): Promise<StorageRecord>
  update(id: string, expectedUpdatedAt: number, input: UpdateStorageRecordInput): Promise<StorageRecord | null>
  softDelete(id: string, expectedUpdatedAt?: number): Promise<boolean>
  setHealth(id: string, health: StorageHealthPatch): Promise<StorageRecord | null>
  /** Replaces the encrypted credentials without counting as an edit, such as after a token refresh. */
  saveCredentials(id: string, credentialsEncrypted: string): Promise<void>
}

export interface CreateMultipartUploadInput {
  objectKey: string
  fileName: string
  totalBytes: number
  partSizeBytes: number
  contentType?: string | null
}

export interface CreateMultipartUploadResult {
  providerUploadId: string
  partSizeBytes?: number
  partCount?: number
  initialParts?: DownloadUploadPartGrant[]
  instant?: boolean
  resultEtag?: string | null
  expiresAt?: number
}

export interface PresignUploadPartInput {
  objectKey: string
  providerUploadId: string
  partNumber: number
  partSizeBytes: number
  totalBytes: number
  expiresInSeconds: number
}

export interface StorageGateway {
  /**
   * `content_range` for a storage whose upload is one resumable URL that takes the bytes in
   * order (Google Drive, OneDrive); its parts must not be sent in parallel. Multipart otherwise.
   */
  readonly uploadMode?: 'content_range'
  probe(config: StorageConfig): Promise<void>
  createMultipartUpload(config: StorageConfig, input: CreateMultipartUploadInput): Promise<CreateMultipartUploadResult>
  presignUploadPart(config: StorageConfig, input: PresignUploadPartInput): Promise<DownloadUploadPartGrant>
  presignUploadParts?(
    config: StorageConfig,
    input: Omit<PresignUploadPartInput, 'partNumber'> & { partNumbers: number[] },
  ): Promise<DownloadUploadPartGrant[]>
  completeMultipartUpload(
    config: StorageConfig,
    input: { objectKey: string; providerUploadId: string; parts: Array<{ partNumber: number; etag: string }> },
  ): Promise<{ etag: string | null }>
  abortMultipartUpload(config: StorageConfig, input: { objectKey: string; providerUploadId: string }): Promise<void>
  /**
   * A short-lived URL that reads the stored object without Airkino credentials.
   * Absent for a storage that cannot hand out one.
   */
  createDownloadLink?(config: StorageConfig, input: { objectKey: string; expiresInSeconds: number }): Promise<string>
  /**
   * The authorized request the Worker makes to read the stored object on a player's behalf.
   * Only for a storage that cannot hand out links (Google Drive): its credentials never leave
   * the Worker.
   */
  createDownloadRequest?(config: StorageConfig, input: { objectKey: string }): Promise<StoredFileRequest>
  /**
   * Lists the files under a folder and its subfolders, one page at a time. Paths and keys are
   * from the storage root: the bucket, the drive, or the configured Google Drive folder.
   */
  listFiles(config: StorageConfig, input: { path: string; cursor: string | null }): Promise<StoredFilePage>
  /**
   * The key of the file an upload to `objectKey` wrote, or null when it is no longer there.
   * ZPan and Google Drive write an upload as its file name in the storage folder, so for them
   * the key differs from the upload's objectKey.
   */
  locateUpload(config: StorageConfig, objectKey: string): Promise<string | null>
  /** The drive's quota in bytes. Absent for a storage that has none to report (S3). */
  readQuota?(config: StorageConfig): Promise<{ totalBytes: number; usedBytes: number } | null>
}

/** A file in a storage, as a listing reports it. */
export interface StoredFile {
  /** Path from the storage root, `/`-separated; the objectKey createDownloadLink takes. */
  key: string
  name: string
  sizeBytes: number
  /** What the storage reports about a video, when it reports anything (Google Drive, OneDrive). */
  media?: StorageScanFileMedia
}

/** An authorized request for a stored file's bytes. */
export interface StoredFileRequest {
  url: string
  headers: Record<string, string>
}

/**
 * How a player reads a stored file: redirected to a short-lived link from the storage, or, for a
 * storage that has no links (Google Drive), through the Worker with an authorized request.
 */
export type StoredFileAccess = { kind: 'redirect'; location: string } | { kind: 'proxy'; request: StoredFileRequest }

/**
 * Remembers how a stored file opens for a while, so a player's next range requests of the same
 * file (a player asks for the start, the end and the keyframes before the first frame) skip the
 * storage's API. A miss, or a cache that fails, only costs the storage round trips again.
 */
export interface StoredFileAccessCache {
  get(key: string): Promise<StoredFileAccess | null>
  put(key: string, access: StoredFileAccess, ttlSeconds: number): Promise<void>
}

/** Reads a stored file through the Worker, forwarding a player's range request. */
export interface StoredFileProxy {
  fetch(request: StoredFileRequest, input: { method: 'GET' | 'HEAD'; range?: string }): Promise<Response>
}

export interface StoredFilePage {
  files: StoredFile[]
  /** Where the next page starts; null after the last page. */
  cursor: string | null
}

/**
 * What the storage use cases are given: the module's own ports, which tests that do not touch
 * storages leave out, the leases a ZPan token refresh runs under, and the settings and usage a
 * Community limit is checked with (what each limit counts belongs to later modules, so the
 * caller passes it in).
 */
export interface StorageDeps {
  storagesRepo?: StoragesRepo
  storageGateways?: Partial<Record<StorageKind, StorageGateway>>
  storedFileAccessCache?: StoredFileAccessCache
  zpanOAuth?: ZpanOAuth
  leases: Leases
  siteSettings: SiteSettings
}

/** What the storage module gives the rest of the server. */
export interface Storage {
  storagesRepo: StoragesRepo
  storageGateways: Partial<Record<StorageKind, StorageGateway>>
  storedFileProxy: StoredFileProxy
  storedFileAccessCache: StoredFileAccessCache
}
