import type {
  MetadataAddon,
  MetadataAddonId,
  MetadataAddonPatch,
  MetadataPreferences,
  MetadataPreferencesPatch,
  MetadataSample,
  MetadataSampleProvider,
} from '@shared/types'
import { apiRequest, mergePatch } from './client'

export async function listMetadataAddons() {
  return apiRequest<{ items: MetadataAddon[] }>('/api/metadata/addons', 'Failed to load metadata providers.')
}

export async function updateMetadataAddon(id: MetadataAddonId, patch: MetadataAddonPatch) {
  return apiRequest<MetadataAddon>(`/api/metadata/addons/${id}`, 'Failed to update the metadata provider.', {
    ...mergePatch(patch),
  })
}

export async function readMetadataSample(provider: MetadataSampleProvider, language: string) {
  const query = new URLSearchParams({ language })
  return apiRequest<MetadataSample>(`/api/metadata/samples/${provider}?${query}`, 'Failed to read a sample.', {
    cache: 'no-store',
  })
}

export async function getMetadataPreferences() {
  return apiRequest<MetadataPreferences>('/api/metadata/preferences', 'Failed to load metadata preferences.')
}

export async function updateMetadataPreferences(patch: MetadataPreferencesPatch) {
  return apiRequest<MetadataPreferences>('/api/metadata/preferences', 'Failed to save metadata preferences.', {
    ...mergePatch(patch),
  })
}

export async function refreshMetadataNow() {
  return apiRequest<MetadataPreferences>('/api/metadata/refreshes', 'Failed to start a metadata refresh.', {
    method: 'POST',
  })
}
