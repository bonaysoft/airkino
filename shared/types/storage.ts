import type { HealthStatus } from './common'

export const STORAGE_KINDS = ['s3', 'zpan', 'google_drive', 'onedrive'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

/** What every user may see of a shared storage. */
export interface StorageChoice {
  id: string
  name: string
  kind: StorageKind
  isDefault: boolean
  isEnabled: boolean
  healthStatus: HealthStatus
}

/** The administrator's view of a shared storage. */
export interface StorageSummary extends StorageChoice {
  endpoint: string
  bucket: string
  region: string
  prefix: string | null
  capacityBytes: number | null
  forcePathStyle: boolean
  credentialsConfigured: boolean
  healthMessage: string | null
  healthCheckedAt: number | null
  createdAt: number
  updatedAt: number
}

export interface StorageCredentialsInput {
  accessKeyId?: string
  secretAccessKey?: string
  sessionToken?: string
  /** ZPan: the sealed authorization the ZPan authorize flow hands the storage form. */
  authorization?: string
  clientId?: string
  clientSecret?: string
  refreshToken?: string
  tenantId?: string
  tokenEndpoint?: string
}

export interface StorageInput {
  name: string
  kind: StorageKind
  endpoint?: string
  bucket?: string
  region?: string
  prefix?: string | null
  capacityBytes?: number | null
  forcePathStyle?: boolean
  isDefault?: boolean
  isEnabled?: boolean
  credentials: StorageCredentialsInput
}

export interface StoragePatch {
  name?: string
  endpoint?: string
  bucket?: string
  region?: string
  prefix?: string | null
  capacityBytes?: number | null
  forcePathStyle?: boolean
  isDefault?: boolean
  isEnabled?: boolean
  credentials?: Partial<StorageCredentialsInput> | null
}

export interface StorageHealth {
  status: HealthStatus
  message: string | null
  checkedAt: number | null
}

export interface DownloadUploadPartGrant {
  partNumber: number
  url: string
  method: 'PUT'
  expiresAt: number
  headers?: Record<string, string>
  offset?: number
  length?: number
}

/** What a storage reports about a video file: Google Drive its picture size and length, OneDrive also its codecs. */
export interface StorageScanFileMedia {
  width: number | null
  height: number | null
  durationSeconds: number | null
  /** The video codec as the storage names it, such as a FourCC (`H264`). */
  videoCodec: string | null
  /** The audio format as the storage names it, such as `AAC`. */
  audioCodec: string | null
  audioChannels: number | null
}
