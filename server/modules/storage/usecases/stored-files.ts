import { ResourceUnavailableError } from '@server/kernel/errors'
import type { StorageKind } from '@shared/types/storage'
import type {
  StorageConfig,
  StorageDeps,
  StorageGateway,
  StoredFileAccess,
  StoredFileAccessCache,
  StoredFileProxy,
} from '../ports'
import { resolveStorageConfig } from './storages'

/** What opening a stored file reads. */
export interface StoredFileDeps {
  storageGateways?: Partial<Record<StorageKind, StorageGateway>>
  storedFileAccessCache?: StoredFileAccessCache
}

/** How long a playback link lasts; players ask for a new one each time they open a file. */
const PLAYBACK_LINK_TTL_SECONDS = 3600

/**
 * How long an opened file is remembered. Well inside every storage's link and access-token
 * lifetime (an hour for S3, ZPan, OneDrive and Google Drive), and long enough to cover a player's
 * opening burst and the seeks that follow it.
 */
export const STORED_FILE_ACCESS_TTL_SECONDS = 600

/** What opening a stored file for a player found. */
export type StoredFileOpening = StoredFileAccess | { kind: 'missing' } | { kind: 'unsupported'; storage: StorageKind }

/**
 * Opens a stored file for a player. `located` says the key is already the one the storage holds
 * the file under; otherwise it is an upload's objectKey and the storage is asked where the upload
 * went first. A file opened in the last few minutes is not asked about again: a player reads a
 * file with many range requests, and each would otherwise pay the storage's API round trips
 * (several for ZPan, OneDrive and Google Drive) before the first byte.
 */
export async function openStoredFile(
  deps: StorageDeps,
  credentialsSecret: string,
  input: { storageId: string; objectKey: string; located: boolean },
): Promise<StoredFileOpening> {
  const cacheKey = [input.located ? 'key' : 'upload', input.storageId, input.objectKey].join('\u0000')
  const cached = await deps.storedFileAccessCache?.get(cacheKey)
  if (cached) return cached
  // The storage's configuration is read only when the file was not opened lately.
  const { config } = await resolveStorageConfig(deps, credentialsSecret, input.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
  // ZPan and Google Drive keep an upload somewhere other than its objectKey.
  const key = input.located ? input.objectKey : await gateway.locateUpload(config, input.objectKey)
  if (!key) return { kind: 'missing' }
  const access = await storedFileAccess(gateway, config, key)
  if (!access) return { kind: 'unsupported', storage: config.kind }
  await deps.storedFileAccessCache?.put(cacheKey, access, STORED_FILE_ACCESS_TTL_SECONDS)
  return access
}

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

export function requireStorageGateway(deps: StoredFileDeps, kind: StorageConfig['kind']): StorageGateway {
  const gateway = deps.storageGateways?.[kind]
  if (!gateway) throw new ResourceUnavailableError('Storage gateway is not configured.')
  return gateway
}

/** An archived file opened for a player: a short-lived link, or its bytes read through the Worker. */
export type ArchivedFileStream =
  | { kind: 'redirect'; location: string }
  /** An archived file on a storage without links, read through the Worker. */
  | { kind: 'proxied'; response: Response }

/** Why an archived file could not be opened. */
export class ArchivedFileError extends Error {
  constructor(
    readonly reason: 'file-not-found' | 'link-unsupported',
    message: string,
  ) {
    super(message)
    this.name = 'ArchivedFileError'
  }
}

/**
 * Opens an archived file for a player: a redirect to a short-lived link from its
 * storage, or, for a storage without links (Google Drive), its bytes through the Worker.
 */
export async function openArchivedFile(
  deps: StorageDeps & { storedFileProxy: StoredFileProxy },
  credentialsSecret: string,
  input: { storageId: string; objectKey: string; range?: string; method: 'GET' | 'HEAD' },
): Promise<ArchivedFileStream> {
  const access = await openStoredFile(deps, credentialsSecret, {
    storageId: input.storageId,
    objectKey: input.objectKey,
    located: false,
  })
  if (access.kind === 'missing') {
    throw new ArchivedFileError('file-not-found', 'The archived file is no longer in its storage.')
  }
  if (access.kind === 'unsupported') {
    throw new ArchivedFileError('link-unsupported', 'The storage cannot hand out a playback link.')
  }
  if (access.kind === 'redirect') return { kind: 'redirect', location: access.location }
  const response = await deps.storedFileProxy.fetch(access.request, { method: input.method, range: input.range })
  return { kind: 'proxied', response }
}
