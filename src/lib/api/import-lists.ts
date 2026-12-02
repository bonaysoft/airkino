import type {
  ImportListFrequency,
  ImportListInput,
  ImportListSummary,
  ImportPolicy,
  NeverGetEntry,
  TraktDeviceLogin,
} from '@shared/types'
import { apiRequest, mergePatch } from './client'

export async function listImportLists() {
  return apiRequest<{ items: ImportListSummary[] }>('/api/import-lists', 'Failed to load lists.')
}

export async function addImportList(input: ImportListInput) {
  return apiRequest<ImportListSummary>('/api/import-lists', 'Failed to add the list.', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function updateImportList(id: string, input: { frequency?: ImportListFrequency; policy?: ImportPolicy }) {
  return apiRequest<ImportListSummary>(`/api/import-lists/${id}`, 'Failed to update the list.', mergePatch(input))
}

export async function deleteImportList(id: string) {
  return apiRequest<void>(`/api/import-lists/${id}`, 'Failed to remove the list.', { method: 'DELETE' })
}

export async function syncImportList(id: string) {
  return apiRequest<ImportListSummary>(`/api/import-lists/${id}/syncs`, 'Failed to sync the list.', { method: 'POST' })
}

/** Starts a Trakt sign-in: the member enters the returned code on trakt.tv. */
export async function startTraktLogin() {
  return apiRequest<TraktDeviceLogin>('/api/trakt-logins', 'Failed to start the Trakt sign-in.', { method: 'POST' })
}

export async function getTraktLogin(id: string) {
  return apiRequest<TraktDeviceLogin>(`/api/trakt-logins/${id}`, 'Failed to check the Trakt sign-in.')
}

/** The member's own never-get list: titles their imports never request. */
export async function listMyNeverGet(): Promise<NeverGetEntry[]> {
  return (await apiRequest<{ items: NeverGetEntry[] }>('/api/me/never-get', 'Failed to load the list.')).items
}

export function addMyNeverGet(input: { mediaKey: string; title: string }) {
  return apiRequest<NeverGetEntry>(`/api/me/never-get/${encodeURIComponent(input.mediaKey)}`, 'Failed to add.', {
    method: 'PUT',
    body: JSON.stringify({ title: input.title }),
  })
}

export function removeMyNeverGet(mediaKey: string): Promise<void> {
  return apiRequest(`/api/me/never-get/${encodeURIComponent(mediaKey)}`, 'Failed to remove.', { method: 'DELETE' })
}
