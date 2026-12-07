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

export interface StoredFileDeps {
  storageGateways?: Partial<Record<StorageKind, StorageGateway>>
  storedFileAccessCache?: StoredFileAccessCache
}

const PLAYBACK_LINK_TTL_SECONDS = 3600

export const STORED_FILE_ACCESS_TTL_SECONDS = 600

export type StoredFileOpening = StoredFileAccess | { kind: 'missing' } | { kind: 'unsupported'; storage: StorageKind }

export async function openStoredFile(
  deps: StorageDeps,
  credentialsSecret: string,
  input: { storageId: string; objectKey: string; located: boolean },
): Promise<StoredFileOpening> {
  const cacheKey = [input.located ? 'key' : 'upload', input.storageId, input.objectKey].join('\u0000')
  const cached = await deps.storedFileAccessCache?.get(cacheKey)
  if (cached) return cached
  const { config } = await resolveStorageConfig(deps, credentialsSecret, input.storageId)
  const gateway = requireStorageGateway(deps, config.kind)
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

export type ArchivedFileStream = { kind: 'redirect'; location: string } | { kind: 'proxied'; response: Response }

export class ArchivedFileError extends Error {
  constructor(
    readonly reason: 'file-not-found' | 'link-unsupported',
    message: string,
  ) {
    super(message)
    this.name = 'ArchivedFileError'
  }
}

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
