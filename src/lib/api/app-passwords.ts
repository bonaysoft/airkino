import type { AppPassword, CreatedAppPassword } from '@shared/types/identity'
import { apiRequest, jsonBody } from './client'

export async function listAppPasswords(): Promise<AppPassword[]> {
  return (await apiRequest<{ items: AppPassword[] }>('/api/app-passwords', 'Failed to load app passwords.')).items
}

/** Creates an app password; the response is the only time its secret is shown. */
export function createAppPassword(name: string): Promise<CreatedAppPassword> {
  return apiRequest<CreatedAppPassword>('/api/app-passwords', 'Failed to create the app password.', jsonBody({ name }))
}

export function deleteAppPassword(id: string): Promise<void> {
  return apiRequest(`/api/app-passwords/${encodeURIComponent(id)}`, 'Failed to revoke the app password.', {
    method: 'DELETE',
  })
}
