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

/** Queues a scan that adds the videos in a storage folder to the Jellyfin libraries. */
export function createStorageScan(input: {
  storageId: string
  path: string
  collectionType: StorageScanCollectionType
}) {
  return apiRequest<StorageScan>('/api/storage-scans', 'Failed to start the scan.', jsonBody(input))
}

/** Video files scans could not identify, oldest found first; optionally of one storage. */
export async function listUnidentifiedFiles(input: { storageId?: string } = {}): Promise<StorageScanFile[]> {
  const result = await apiRequest<{ items: StorageScanFile[] }>(
    `/api/storage-scan-files${query(input)}`,
    'Failed to load the unidentified files.',
  )
  return result.items
}

/** The system's guesses for an unidentified file, best first. */
export async function listScanFileCandidates(fileId: string): Promise<StorageScanFileCandidate[]> {
  const result = await apiRequest<{ items: StorageScanFileCandidate[] }>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/candidates`,
    'Failed to load the guesses.',
  )
  return result.items
}

/** Matches an unidentified file to a TMDB title, which moves it into the library. */
export function matchScanFile(fileId: string, match: StorageScanFileMatch) {
  return apiRequest<StorageScanFile>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/match`,
    'Failed to match the file.',
    jsonBody(match),
  )
}

/** Skips an unidentified file; later scans do not offer it again. */
export function skipScanFile(fileId: string) {
  return apiRequest<StorageScanFile>(
    `/api/storage-scan-files/${encodeURIComponent(fileId)}/skip`,
    'Failed to skip the file.',
    {
      method: 'POST',
    },
  )
}

/** How full each storage is by kind of content, and the library totals. */
export function getStorageUsage() {
  return apiRequest<StorageUsageReport>('/api/storage-usage', 'Failed to load storage usage.')
}
