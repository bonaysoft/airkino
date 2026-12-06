import type { FulfilmentRules, FulfilmentTarget } from '@shared/fulfilment-rules'
import type { IndexerActivity, IndexerSearchItem } from '@shared/types/acquisition'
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

export async function listIndexerActivity(): Promise<IndexerActivity[]> {
  return (await apiRequest<{ items: IndexerActivity[] }>('/api/indexer-activity', 'Failed to load activity.')).items
}
