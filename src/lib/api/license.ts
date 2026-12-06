import type { EditionSummary } from '@shared/editions'
import type { InstanceClaim, InstanceLicense } from '@shared/types/platform'
import { apiRequest } from './client'

/** Administrators only: this instance's license as of the last sync. */
export async function getLicense() {
  return apiRequest<InstanceLicense>('/api/license', 'Failed to load the license.')
}

/** Administrators only: syncs the license with the cloud now and returns it. */
export async function syncLicense() {
  return apiRequest<InstanceLicense>('/api/license/syncs', 'Failed to sync the license.', { method: 'POST' })
}

/** Administrators only: the edition, usage against Community's limits, and hosted-download usage. */
export async function getEdition() {
  return apiRequest<EditionSummary>('/api/edition', 'Failed to load the edition.')
}

/** Administrators only: starts connecting this instance to a cloud account; the code is approved in the cloud. */
export async function startLicenseClaim() {
  return apiRequest<InstanceClaim>('/api/license/claims', 'Failed to start connecting the account.', {
    method: 'POST',
  })
}
