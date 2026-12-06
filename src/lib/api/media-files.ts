import type { PlayAddress } from '@shared/types/library'
import { apiRequest } from './client'

/** A short-lived address of a version that an external player opens without signing in. */
export function createPlayAddress(fileId: string): Promise<PlayAddress> {
  return apiRequest<PlayAddress>(
    `/api/media-files/${encodeURIComponent(fileId)}/play-addresses`,
    'Failed to prepare the version for an external player.',
    { method: 'POST' },
  )
}
