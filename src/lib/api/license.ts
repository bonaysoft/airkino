import type { EditionSummary } from '@shared/editions'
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

/** Administrators only: the edition, usage against Community's limits, and hosted-download usage. */
export async function getEdition() {
  return apiRequest<EditionSummary>('/api/edition', 'Failed to load the edition.')
}

/** Administrators only: activates a licence code at Charter and applies it at once. */
export async function activateLicense(licenseCode: string) {
  return apiRequest<InstanceLicense>('/api/license/activations', 'Failed to activate the licence code.', {
    method: 'POST',
    body: JSON.stringify({ licenseCode }),
  })
}
