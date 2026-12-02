import type { InstanceLicense } from '@shared/types'
import { apiRequest } from './client'

/** Administrators only: this instance's license as of the last sync. */
export async function getLicense() {
  return apiRequest<InstanceLicense>('/api/license', 'Failed to load the license.')
}

/** Administrators only: syncs the license with Charter now and returns it. */
export async function syncLicense() {
  return apiRequest<InstanceLicense>('/api/license/syncs', 'Failed to sync the license.', { method: 'POST' })
}
