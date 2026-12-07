import type {
  StorageScan,
  StorageScanCollectionType,
  StorageScanFile,
  StorageScanFileCandidate,
  StorageScanFileMatch,
  StorageUsageReport,
} from '@shared/types/library'
import { apiRequest, jsonBody, query } from './client'

export async function listStorageScans(input: { page: number; pageSize: number }): Promise<StorageScan[]> {
  const result = await apiRequest<{ items: StorageScan[] }>(
    `/api/storage-scans${query(input)}`,
    'Failed to load storage scans.',
  )
  return result.items
}

export function createStorageScan(input: {
  storageId: string
  path: string
  collectionType: StorageScanCollectionType
}) {
  return apiRequest<StorageScan>('/api/storage-scans', 'Failed to start the scan.', jsonBody(input))
}

export async function listUnidentifiedFiles(input: { storageId?: string } = {}): Promise<StorageScanFile[]> {
  const result = await apiRequest<{ items: StorageScanFile[] }>(
    `/api/storage-scan-files${query(input)}`,
    'Failed to load the unidentified files.',
  )
  return result.items
}

export async function listScanFileCandidates(fileId: string): Promise<StorageScanFileCandidate[]> {
  const result = await apiRequest<{ items: StorageScanFileCandidate[] }>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/candidates`,
    'Failed to load the guesses.',
  )
  return result.items
}

export function matchScanFile(fileId: string, match: StorageScanFileMatch) {
  return apiRequest<StorageScanFile>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/match`,
    'Failed to match the file.',
    { method: 'PUT', body: JSON.stringify(match) },
  )
}

export function skipScanFile(fileId: string) {
  return apiRequest<StorageScanFile>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/skip`,
    'Failed to skip the file.',
    { method: 'PUT' },
  )
}

export function getStorageUsage() {
  return apiRequest<StorageUsageReport>('/api/storage-usage', 'Failed to load storage usage.')
}
