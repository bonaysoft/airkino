import type { MusicCollectionSummary } from '@shared/types/shelf'
import type {
  ConnectorProviderSummary,
  ConnectorSummary,
  ConnectorSyncJobSummary,
  DoubanConnectorInput,
  ImportPolicy,
  MusicProfileConnectorInput,
  MusicProfileSummary,
} from '@shared/types/subscriptions'
import { apiRequest, mergePatch } from './client'

export async function listConnectors() {
  return apiRequest<{ items: ConnectorSummary[] }>('/api/connectors', 'Failed to load connectors.')
}

export async function listConnectorProviders() {
  return apiRequest<{ items: ConnectorProviderSummary[] }>(
    '/api/connectors/providers',
    'Failed to load connector providers.',
  )
}

export async function saveDoubanConnector(input: DoubanConnectorInput) {
  return apiRequest<ConnectorSummary>('/api/connectors', 'Failed to save Douban connector.', {
    method: 'POST',
    body: JSON.stringify({ kind: 'douban', ...input }),
  })
}

export async function updateConnector(id: string, input: { enabled?: boolean; requestPolicy?: ImportPolicy }) {
  return apiRequest<ConnectorSummary>(`/api/connectors/${id}`, 'Failed to update connector.', {
    ...mergePatch(input),
  })
}

export async function deleteConnector(id: string) {
  return apiRequest<void>(`/api/connectors/${id}`, 'Failed to delete connector.', {
    method: 'DELETE',
  })
}

export async function syncConnector(id: string) {
  return apiRequest<ConnectorSyncJobSummary>('/api/connector-sync-jobs', 'Failed to sync connector.', {
    method: 'POST',
    body: JSON.stringify({ connectorId: id }),
    headers: { 'Idempotency-Key': crypto.randomUUID() },
  })
}

/** Public profiles a profile link, an id or a nickname names on a music service, best match first. */
export async function findMusicProfiles(platform: string, q: string) {
  return apiRequest<{ items: MusicProfileSummary[] }>(
    `/api/music-profiles?${new URLSearchParams({ platform, q })}`,
    'Failed to find profiles.',
  )
}

/** Links, or changes, the member's public profile on a music service. */
export async function linkMusicProfile(input: MusicProfileConnectorInput) {
  return apiRequest<ConnectorSummary>('/api/connectors', 'Failed to link the profile.', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export async function listConnectorPlaylists(id: string) {
  return apiRequest<{ items: MusicCollectionSummary[] }>(
    `/api/connectors/${id}/playlists`,
    'Failed to load connector playlists.',
  )
}

export async function saveConnectorPlaylistSelection(id: string, selectedPlaylistIds: string[]) {
  return apiRequest<{ selectedPlaylistIds: string[]; links: { syncJob: string } }>(
    `/api/connectors/${id}/playlist-selection`,
    'Failed to update playlist selection.',
    { method: 'PUT', body: JSON.stringify({ selectedPlaylistIds }) },
  )
}
