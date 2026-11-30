import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { StaleWriteError, type StorageRecord } from './ports'
import {
  checkStorageHealth,
  createStorage,
  deleteStorage,
  getStorage,
  listStorages,
  parseStorageEtag,
  storageEtag,
  updateStorage,
} from './storages'

const SECRET = '0123456789abcdef0123456789abcdef'

function createInMemoryDeps() {
  const store = new Map<string, StorageRecord>()
  const probe = vi.fn(async () => undefined)
  const deps = {
    storagesRepo: {
      async list(userId: string) {
        const items = [...store.values()].filter((r) => r.userId === userId && r.deletedAt === null)
        return { items, total: items.length }
      },
      async get(userId: string, id: string) {
        const record = store.get(id)
        return record && record.userId === userId && record.deletedAt === null ? record : null
      },
      async getEnabled(userId: string, id: string) {
        const record = store.get(id)
        return record && record.userId === userId && record.isEnabled && record.deletedAt === null ? record : null
      },
      async getDefault(userId: string) {
        return (
          [...store.values()].find((r) => r.userId === userId && r.isDefault && r.isEnabled && r.deletedAt === null) ??
          null
        )
      },
      async create(input: Parameters<NonNullable<Deps['storagesRepo']>['create']>[0]) {
        const record: StorageRecord = {
          ...input,
          healthStatus: 'unknown',
          healthMessage: null,
          healthCheckedAt: null,
          deletedAt: null,
        }
        store.set(record.id, record)
        return record
      },
      async update(
        userId: string,
        id: string,
        expectedUpdatedAt: number,
        input: Parameters<NonNullable<Deps['storagesRepo']>['update']>[3],
      ) {
        const current = store.get(id)
        if (
          !current ||
          current.userId !== userId ||
          current.deletedAt !== null ||
          current.updatedAt !== expectedUpdatedAt
        ) {
          return null
        }
        const updated: StorageRecord = {
          ...current,
          ...input,
          updatedAt: Math.max(Date.now(), expectedUpdatedAt + 1),
        }
        store.set(id, updated)
        return updated
      },
      async softDelete(userId: string, id: string, expectedUpdatedAt?: number) {
        const current = store.get(id)
        if (!current || current.userId !== userId || current.deletedAt !== null) return false
        if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) return false
        store.set(id, { ...current, deletedAt: Date.now(), isDefault: false, isEnabled: false })
        return true
      },
      async setHealth(
        userId: string,
        id: string,
        health: { status: 'online' | 'offline'; message: string; checkedAt: number },
      ) {
        const current = store.get(id)
        if (!current || current.userId !== userId || current.deletedAt !== null) return null
        const updated: StorageRecord = {
          ...current,
          healthStatus: health.status,
          healthMessage: health.message,
          healthCheckedAt: health.checkedAt,
        }
        store.set(id, updated)
        return updated
      },
    },
    storageGateways: {
      s3: {
        probe,
        createMultipartUpload: vi.fn(),
        presignUploadPart: vi.fn(),
        completeMultipartUpload: vi.fn(),
        abortMultipartUpload: vi.fn(),
      },
    },
  } as unknown as Deps
  return { deps, store, probe }
}

describe('storages usecases', () => {
  it('creates, updates with ETag, probes health, and soft-deletes storages without echoing credentials', async () => {
    const { deps, store, probe } = createInMemoryDeps()

    const created = await createStorage(deps, SECRET, 'user-1', {
      name: 'Main S3',
      kind: 's3',
      endpoint: 'https://s3.example.test/',
      bucket: 'media',
      region: 'us-east-1',
      prefix: '/zme/',
      isDefault: true,
      credentials: { accessKeyId: 'AKIA_TEST', secretAccessKey: 'SECRET_TEST' },
    })

    expect(created.endpoint).toBe('https://s3.example.test')
    expect(created.prefix).toBe('zme')
    expect(created.credentialsConfigured).toBe(true)
    expect(JSON.stringify(created)).not.toContain('AKIA_TEST')
    expect(JSON.stringify(created)).not.toContain('SECRET_TEST')
    expect(store.get(created.id)?.credentialsEncrypted).toMatch(/^v1\./)

    const etag = storageEtag(created)
    expect(parseStorageEtag(etag, created.id)).toBe(created.updatedAt)
    expect(parseStorageEtag('"wrong"', created.id)).toBeNull()

    await expect(
      updateStorage(deps, SECRET, 'user-1', created.id, created.updatedAt - 1, { name: 'Stale' }),
    ).rejects.toBeInstanceOf(StaleWriteError)

    const updated = await updateStorage(deps, SECRET, 'user-1', created.id, created.updatedAt, {
      name: 'Renamed S3',
      credentials: { accessKeyId: 'AKIA_NEW' },
    })
    expect(updated?.name).toBe('Renamed S3')

    const healthOnline = await checkStorageHealth(deps, SECRET, 'user-1', created.id)
    expect(healthOnline?.status).toBe('online')
    expect(probe).toHaveBeenCalledOnce()

    probe.mockRejectedValueOnce(new Error('Bucket denied'))
    const healthOffline = await checkStorageHealth(deps, SECRET, 'user-1', created.id)
    expect(healthOffline?.status).toBe('offline')
    expect(healthOffline?.message).toBe('Bucket denied')

    const listed = await listStorages(deps, 'user-1', { page: 1, pageSize: 20 })
    expect(listed.total).toBe(1)

    expect(await deleteStorage(deps, 'user-1', created.id)).toBe(true)
    expect(await getStorage(deps, 'user-1', created.id)).toBeNull()
  })
})
