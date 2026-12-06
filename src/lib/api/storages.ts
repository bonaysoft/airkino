import type { StorageChoice, StorageHealth, StorageInput, StoragePatch, StorageSummary } from '@shared/types/storage'
import { ApiError, type ApiPage, apiRequest, jsonBody, mergePatch } from './client'

export interface StorageWithEtag {
  item: StorageSummary
  etag: string | null
}

/** Administrators only: the full shared storages. */
export async function listStorages() {
  return apiRequest<ApiPage<StorageSummary>>('/api/storages?page=1&pageSize=50', 'Failed to load storages.')
}

/** Any user: the enabled shared storages; downloads go to the default one. */
export async function listStorageChoices() {
  return apiRequest<ApiPage<StorageChoice>>('/api/storages?page=1&pageSize=50', 'Failed to load storages.')
}

export async function createStorage(input: StorageInput): Promise<StorageWithEtag> {
  return requestWithEtag<StorageSummary>('/api/storages', 'Failed to create storage.', jsonBody(input))
}

export async function getStorage(storageId: string): Promise<StorageWithEtag> {
  return requestWithEtag<StorageSummary>(`/api/storages/${storageId}`, 'Failed to load storage.')
}

export async function updateStorage(storageId: string, etag: string, input: StoragePatch): Promise<StorageWithEtag> {
  const init = mergePatch(input)
  return requestWithEtag<StorageSummary>(`/api/storages/${storageId}`, 'Failed to update storage.', {
    ...init,
    headers: {
      ...init.headers,
      'If-Match': etag,
    },
  })
}

export async function deleteStorage(storageId: string, etag?: string) {
  return apiRequest<void>(`/api/storages/${storageId}`, 'Failed to delete storage.', {
    method: 'DELETE',
    headers: etag ? { 'If-Match': etag } : undefined,
  })
}

export async function checkStorageHealth(storageId: string) {
  return apiRequest<StorageHealth>(`/api/storages/${storageId}/health`, 'Failed to check storage health.', {
    method: 'GET',
    cache: 'no-store',
  })
}

async function requestWithEtag<T>(
  path: string,
  fallbackMessage: string,
  init?: RequestInit,
): Promise<{ item: T; etag: string | null }> {
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  if (!response.ok) {
    let message = fallbackMessage
    let problem: Record<string, unknown> | undefined
    try {
      const payload = (await response.clone().json()) as { detail?: string; error?: string; code?: string }
      message = payload.detail || payload.error || fallbackMessage
      problem = payload as Record<string, unknown>
    } catch {
      // Ignore parse error.
    }
    // Keep the problem body, so a `pro-required` answer can be explained (ADR 0010).
    throw new ApiError(message, response.status, typeof problem?.code === 'string' ? problem.code : undefined, problem)
  }
  const item = (await response.json()) as T
  return { item, etag: response.headers.get('ETag') }
}
