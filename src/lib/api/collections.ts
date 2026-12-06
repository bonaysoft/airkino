import type { CollectionDetails, Collections } from '@shared/types/shelf'
import { apiRequest, query } from './client'

export function listCollections(): Promise<Collections> {
  return apiRequest('/api/collections', 'Failed to load the collections.')
}

export function getCollection(id: string, language: string): Promise<CollectionDetails> {
  return apiRequest(
    `/api/collections/${encodeURIComponent(id)}${query({ language })}`,
    'Failed to load the collection.',
  )
}

export function getTmdbCollection(tmdbCollectionId: number, language: string): Promise<CollectionDetails> {
  return apiRequest(`/api/collections/tmdb/${tmdbCollectionId}${query({ language })}`, 'Failed to load the collection.')
}
