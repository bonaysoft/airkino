import type { InstanceSettings, InstanceSettingsPatch } from '@shared/types/platform'
import { apiRequest, mergePatch } from './client'

/** Administrators only: the settings kept for the whole instance (Admin › Instance). */
export async function getInstanceSettings() {
  return apiRequest<InstanceSettings>('/api/instance-settings', 'Failed to load the instance settings.')
}

/** Administrators only: changes some of them; a field left out is kept, null clears it. */
export async function updateInstanceSettings(patch: InstanceSettingsPatch) {
  return apiRequest<InstanceSettings>(
    '/api/instance-settings',
    'Failed to save the instance settings.',
    mergePatch(patch),
  )
}
