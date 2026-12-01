import type { StorageScan, StorageScanCollectionType } from '@shared/types'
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
