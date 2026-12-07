import type { HealthStatus } from './common'

export const STORAGE_KINDS = ['s3', 'zpan', 'google_drive', 'onedrive'] as const
export type StorageKind = (typeof STORAGE_KINDS)[number]

export interface StorageChoice {
  id: string
  name: string
  kind: StorageKind
  isDefault: boolean
  isEnabled: boolean
  healthStatus: HealthStatus
}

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

export interface StorageScanFileMedia {
  width: number | null
  height: number | null
  durationSeconds: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioChannels: number | null
}
