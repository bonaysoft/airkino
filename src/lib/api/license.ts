import type { EditionSummary } from '@shared/editions'
import type { InstanceClaim, InstanceLicense, LicenseSync } from '@shared/types/platform'
import { apiRequest } from './client'

export async function getLicense() {
  return apiRequest<InstanceLicense>('/api/license', 'Failed to load the license.')
}

export async function syncLicense() {
  const sync = await apiRequest<LicenseSync>('/api/license/syncs', 'Failed to sync the license.', { method: 'POST' })
  return sync.license
}

export async function getEdition() {
  return apiRequest<EditionSummary>('/api/edition', 'Failed to load the edition.')
}

export async function startLicenseClaim() {
  return apiRequest<InstanceClaim>('/api/license/claims', 'Failed to start connecting the account.', {
    method: 'POST',
  })
}
