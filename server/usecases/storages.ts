import { decryptConnectorPayload, encryptConnectorPayload } from '@server/domain/connector-credentials'
import { generateUuidV7 } from '@server/domain/uuidv7'
import type { StorageCredentialsInput, StorageHealth, StorageInput, StoragePatch, StorageSummary } from '@shared/types'
import type { Deps } from './deps'
import { StaleWriteError, type StorageConfig, type StorageRecord } from './ports'
import { ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

export function storageEtag(record: Pick<StorageRecord, 'id' | 'updatedAt'>): string {
  return `"storage-${record.id}-${record.updatedAt}"`
}

export function parseStorageEtag(headerValue: string, id: string): number | null {
  const trimmed = headerValue.trim()
  const prefix = `"storage-${id}-`
  if (!trimmed.startsWith(prefix) || !trimmed.endsWith('"')) return null
  const rawTimestamp = trimmed.slice(prefix.length, -1)
  if (!/^\d+$/u.test(rawTimestamp)) return null
  const parsed = Number(rawTimestamp)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export async function listStorages(
  deps: Deps,
  userId: string,
  input: { page: number; pageSize: number },
): Promise<{ items: StorageSummary[]; total: number }> {
  const repo = requireStoragesRepo(deps)
  const result = await repo.list(userId, input)
  return {
    items: result.items.map(toSummary),
    total: result.total,
  }
}

export async function getStorage(deps: Deps, userId: string, storageId: string): Promise<StorageSummary | null> {
  const repo = requireStoragesRepo(deps)
  const record = await repo.get(userId, storageId)
  return record ? toSummary(record) : null
}

export async function createStorage(
  deps: Deps,
  credentialsSecret: string,
  userId: string,
  input: StorageInput,
): Promise<StorageSummary> {
  const repo = requireStoragesRepo(deps)
  const now = Date.now()
  const credentialsEncrypted = await encryptConnectorPayload(credentialsSecret, normalizeCredentials(input.credentials))
  const record = await repo.create({
    id: generateUuidV7(now),
    userId,
    name: input.name.trim(),
    kind: input.kind,
    endpoint: input.endpoint.trim().replace(/\/+$/u, ''),
    bucket: input.bucket.trim(),
    region: input.region.trim() || 'auto',
    prefix: normalizePrefix(input.prefix),
    credentialsEncrypted,
    options: { forcePathStyle: input.forcePathStyle !== false },
    isDefault: input.isDefault ?? false,
    isEnabled: input.isEnabled ?? true,
    createdAt: now,
    updatedAt: now,
  })
  return toSummary(record)
}

export async function updateStorage(
  deps: Deps,
  credentialsSecret: string,
  userId: string,
  storageId: string,
  expectedUpdatedAt: number,
  patch: StoragePatch,
): Promise<StorageSummary | null> {
  const repo = requireStoragesRepo(deps)
  const current = await repo.get(userId, storageId)
  if (!current) return null
  if (current.updatedAt !== expectedUpdatedAt) throw new StaleWriteError()

  let credentialsEncrypted = current.credentialsEncrypted
  if (patch.credentials && Object.keys(patch.credentials).length > 0) {
    const existing = await decryptStorageCredentials(credentialsSecret, current.credentialsEncrypted)
    const merged: StorageCredentialsInput = {
      accessKeyId: patch.credentials.accessKeyId?.trim() || existing.accessKeyId,
      secretAccessKey: patch.credentials.secretAccessKey?.trim() || existing.secretAccessKey,
      ...(patch.credentials.sessionToken !== undefined
        ? patch.credentials.sessionToken.trim()
          ? { sessionToken: patch.credentials.sessionToken.trim() }
          : {}
        : existing.sessionToken
          ? { sessionToken: existing.sessionToken }
          : {}),
    }
    credentialsEncrypted = await encryptConnectorPayload(credentialsSecret, merged)
  }

  const updated = await repo.update(userId, storageId, expectedUpdatedAt, {
    name: patch.name !== undefined ? patch.name.trim() : current.name,
    endpoint: patch.endpoint !== undefined ? patch.endpoint.trim().replace(/\/+$/u, '') : current.endpoint,
    bucket: patch.bucket !== undefined ? patch.bucket.trim() : current.bucket,
    region: patch.region !== undefined ? patch.region.trim() || 'auto' : current.region,
    prefix: patch.prefix !== undefined ? normalizePrefix(patch.prefix) : current.prefix,
    credentialsEncrypted,
    options: {
      forcePathStyle: patch.forcePathStyle !== undefined ? patch.forcePathStyle : current.options.forcePathStyle,
    },
    isDefault: patch.isDefault !== undefined ? patch.isDefault : current.isDefault,
    isEnabled: patch.isEnabled !== undefined ? patch.isEnabled : current.isEnabled,
  })
  if (!updated) throw new StaleWriteError()
  return toSummary(updated)
}

export async function deleteStorage(
  deps: Deps,
  userId: string,
  storageId: string,
  expectedUpdatedAt?: number,
): Promise<boolean> {
  const repo = requireStoragesRepo(deps)
  const current = await repo.get(userId, storageId)
  if (!current) return false
  if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
    throw new StaleWriteError()
  }
  const deleted = await repo.softDelete(userId, storageId, expectedUpdatedAt ?? current.updatedAt)
  if (!deleted && (await repo.get(userId, storageId))) throw new StaleWriteError()
  return deleted
}

export async function checkStorageHealth(
  deps: Deps,
  credentialsSecret: string,
  userId: string,
  storageId: string,
): Promise<StorageHealth | null> {
  const repo = requireStoragesRepo(deps)
  const record = await repo.get(userId, storageId)
  if (!record) return null

  const gateway = deps.storageGateways?.[record.kind]
  if (!gateway) throw new ResourceUnavailableError('Storage gateway is not configured.')

  const checkedAt = Date.now()
  let status: 'online' | 'offline' = 'online'
  let message = 'Connection check succeeded.'
  try {
    const config = await toStorageConfig(credentialsSecret, record)
    await gateway.probe(config)
  } catch (error) {
    status = 'offline'
    message = error instanceof Error ? error.message : 'Connection check failed.'
  }

  const updated = await repo.setHealth(userId, storageId, { status, message, checkedAt })
  if (!updated) return null
  return {
    status: updated.healthStatus,
    message: updated.healthMessage,
    checkedAt: updated.healthCheckedAt,
  }
}

export async function resolveStorageConfig(
  deps: Deps,
  credentialsSecret: string,
  userId: string,
  storageId: string,
): Promise<{ record: StorageRecord; config: StorageConfig }> {
  const repo = requireStoragesRepo(deps)
  const record = await repo.getEnabled(userId, storageId)
  if (!record) throw new ResourceNotFoundError('Storage not found.')
  return {
    record,
    config: await toStorageConfig(credentialsSecret, record),
  }
}

async function toStorageConfig(credentialsSecret: string, record: StorageRecord): Promise<StorageConfig> {
  const credentials = await decryptStorageCredentials(credentialsSecret, record.credentialsEncrypted)
  return {
    kind: record.kind,
    endpoint: record.endpoint,
    bucket: record.bucket,
    region: record.region,
    prefix: record.prefix,
    credentials,
    options: record.options,
  }
}

async function decryptStorageCredentials(secret: string, envelope: string): Promise<StorageCredentialsInput> {
  const payload = (await decryptConnectorPayload(secret, envelope)) as Partial<StorageCredentialsInput> | null
  if (!payload || typeof payload.accessKeyId !== 'string' || typeof payload.secretAccessKey !== 'string') {
    throw new Error('Storage credentials are invalid.')
  }
  return {
    accessKeyId: payload.accessKeyId,
    secretAccessKey: payload.secretAccessKey,
    ...(typeof payload.sessionToken === 'string' && payload.sessionToken ? { sessionToken: payload.sessionToken } : {}),
  }
}

function normalizeCredentials(credentials: StorageCredentialsInput): StorageCredentialsInput {
  return {
    accessKeyId: credentials.accessKeyId.trim(),
    secretAccessKey: credentials.secretAccessKey.trim(),
    ...(credentials.sessionToken?.trim() ? { sessionToken: credentials.sessionToken.trim() } : {}),
  }
}

function normalizePrefix(prefix: string | null | undefined): string | null {
  if (!prefix) return null
  const trimmed = prefix.trim().replace(/^\/+|\/+$/gu, '')
  return trimmed || null
}

function requireStoragesRepo(deps: Deps) {
  if (!deps.storagesRepo) throw new ResourceUnavailableError('Storage repository is not configured.')
  return deps.storagesRepo
}

function toSummary(record: StorageRecord): StorageSummary {
  return {
    id: record.id,
    name: record.name,
    kind: record.kind,
    endpoint: record.endpoint,
    bucket: record.bucket,
    region: record.region,
    prefix: record.prefix,
    forcePathStyle: record.options.forcePathStyle,
    isDefault: record.isDefault,
    isEnabled: record.isEnabled,
    credentialsConfigured: Boolean(record.credentialsEncrypted),
    healthStatus: record.healthStatus,
    healthMessage: record.healthMessage,
    healthCheckedAt: record.healthCheckedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}
