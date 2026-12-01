import type { Deps } from './deps'
import type { StorageConfig, StorageGateway, StoredFileRequest } from './ports'
import { ResourceUnavailableError } from './resource-errors'

/** How long a playback link lasts; players ask for a new one each time they open a file. */
const PLAYBACK_LINK_TTL_SECONDS = 3600

/**
 * How a player reads a stored file: redirected to a short-lived link from the storage, or, for a
 * storage that has no links (Google Drive), through the Worker with an authorized request.
 * Null when the storage offers neither.
 */
export type StoredFileAccess = { kind: 'redirect'; location: string } | { kind: 'proxy'; request: StoredFileRequest }

export async function storedFileAccess(
  gateway: StorageGateway,
  config: StorageConfig,
  key: string,
): Promise<StoredFileAccess | null> {
  if (gateway.createDownloadLink) {
    const location = await gateway.createDownloadLink(config, {
      objectKey: key,
      expiresInSeconds: PLAYBACK_LINK_TTL_SECONDS,
    })
    return { kind: 'redirect', location }
  }
  if (gateway.createDownloadRequest) {
    return { kind: 'proxy', request: await gateway.createDownloadRequest(config, { objectKey: key }) }
  }
  return null
}

export function requireStorageGateway(deps: Deps, kind: StorageConfig['kind']): StorageGateway {
  const gateway = deps.storageGateways?.[kind]
  if (!gateway) throw new ResourceUnavailableError('Storage gateway is not configured.')
  return gateway
}
