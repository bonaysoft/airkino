import type { FulfilmentRules, FulfilmentTarget } from '@shared/fulfilment-rules'
import type { IndexerActivity, IndexerSearchItem, NeverGetEntry } from '@shared/types'
import { apiRequest } from './client'

export function getFulfilmentRules() {
  return apiRequest<FulfilmentRules>('/api/fulfilment-rules', 'Failed to load the rules.')
}

export function saveFulfilmentRules(rules: FulfilmentRules) {
  return apiRequest<FulfilmentRules>('/api/fulfilment-rules', 'Failed to save the rules.', {
    method: 'PUT',
    body: JSON.stringify(rules),
  })
}

export interface RulesPreview {
  sample: { mediaKey: string; title: string; year: string | null; imageUrl: string | null } | null
  target: FulfilmentTarget | null
  releases: IndexerSearchItem[]
}

/** A sample title and every release found for it; the page applies the rules to them. */
export function getRulesPreview(kind: 'video' | 'music' | 'book') {
  return apiRequest<RulesPreview>(`/api/fulfilment-rules/preview?kind=${kind}`, 'Failed to load the preview.')
}

export async function listNeverGet(): Promise<NeverGetEntry[]> {
  return (await apiRequest<{ items: NeverGetEntry[] }>('/api/never-get', 'Failed to load the list.')).items
}

export function addNeverGet(input: { mediaKey: string; title: string; note?: string | null }) {
  return apiRequest<NeverGetEntry>(`/api/never-get/${encodeURIComponent(input.mediaKey)}`, 'Failed to add.', {
    method: 'PUT',
    body: JSON.stringify({ title: input.title, note: input.note ?? null }),
  })
}

export function removeNeverGet(mediaKey: string): Promise<void> {
  return apiRequest(`/api/never-get/${encodeURIComponent(mediaKey)}`, 'Failed to remove.', { method: 'DELETE' })
}

export async function listIndexerActivity(): Promise<IndexerActivity[]> {
  return (await apiRequest<{ items: IndexerActivity[] }>('/api/indexer-activity', 'Failed to load activity.')).items
}
