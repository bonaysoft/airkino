import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { StaleWriteError, type StorageRecord } from './ports'
import {
  checkStorageHealth,
  createStorage,
  deleteStorage,
  getStorage,
  getStorageChoice,
  listStorageChoices,
  listStorages,
  parseStorageEtag,
  storageEtag,
  updateStorage,
} from './storages'

/** Pro, as the last license sync left it: these tests exercise what Community limits (ADR 0010). */
const PRO_LICENCE = {
  instanceRegistrationsRepo: { get: async () => ({ license: { status: 'active', entitlements: ['pro'] } }) },
}

const SECRET = '0123456789abcdef0123456789abcdef'

function createInMemoryDeps() {
  const store = new Map<string, StorageRecord>()
  const probe = vi.fn(async () => undefined)
  const deps = {
    storagesRepo: {
      async list() {
        const items = [...store.values()].filter((r) => r.deletedAt === null)
        return { items, total: items.length }
      },
      async listEnabled() {
        return [...store.values()].filter((r) => r.isEnabled && r.deletedAt === null)
      },
      async get(id: string) {
        const record = store.get(id)
        return record && record.deletedAt === null ? record : null
      },
      async getEnabled(id: string) {
        const record = store.get(id)
        return record?.isEnabled && record.deletedAt === null ? record : null
      },
      async getDefault() {
        return [...store.values()].find((r) => r.isDefault && r.isEnabled && r.deletedAt === null) ?? null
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
        id: string,
        expectedUpdatedAt: number,
        input: Parameters<NonNullable<Deps['storagesRepo']>['update']>[2],
      ) {
        const current = store.get(id)
        if (!current || current.deletedAt !== null || current.updatedAt !== expectedUpdatedAt) {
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
      async softDelete(id: string, expectedUpdatedAt?: number) {
        const current = store.get(id)
        if (!current || current.deletedAt !== null) return false
        if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) return false
        store.set(id, { ...current, deletedAt: Date.now(), isDefault: false, isEnabled: false })
        return true
      },
      async setHealth(id: string, health: { status: 'online' | 'offline'; message: string; checkedAt: number }) {
        const current = store.get(id)
        if (!current || current.deletedAt !== null) return null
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
      zpan: {
        probe,
        createMultipartUpload: vi.fn(),
        presignUploadPart: vi.fn(),
        completeMultipartUpload: vi.fn(),
        abortMultipartUpload: vi.fn(),
      },
      google_drive: {
        probe,
        createMultipartUpload: vi.fn(),
        presignUploadPart: vi.fn(),
        completeMultipartUpload: vi.fn(),
        abortMultipartUpload: vi.fn(),
      },
      onedrive: {
        probe,
        createMultipartUpload: vi.fn(),
        presignUploadPart: vi.fn(),
        completeMultipartUpload: vi.fn(),
        abortMultipartUpload: vi.fn(),
      },
    },
    ...PRO_LICENCE,
  } as unknown as Deps
  return { deps, store, probe }
}

describe('storages usecases', () => {
  it('creates, updates with ETag, probes health, and soft-deletes storages without echoing credentials', async () => {
    const { deps, store, probe } = createInMemoryDeps()

    const created = await createStorage(deps, SECRET, {
      name: 'Main S3',
      kind: 's3',
      endpoint: 'https://s3.example.test/',
      bucket: 'media',
      region: 'us-east-1',
      prefix: '/airkino/',
      isDefault: true,
      credentials: { accessKeyId: 'AKIA_TEST', secretAccessKey: 'SECRET_TEST' },
    })

    expect(created.endpoint).toBe('https://s3.example.test')
    expect(created.prefix).toBe('airkino')
    expect(created.credentialsConfigured).toBe(true)
    expect(JSON.stringify(created)).not.toContain('AKIA_TEST')
    expect(JSON.stringify(created)).not.toContain('SECRET_TEST')
    expect(store.get(created.id)?.credentialsEncrypted).toMatch(/^v1\./)

    const etag = storageEtag(created)
    expect(parseStorageEtag(etag, created.id)).toBe(created.updatedAt)
    expect(parseStorageEtag('"wrong"', created.id)).toBeNull()

    await expect(
      updateStorage(deps, SECRET, created.id, created.updatedAt - 1, { name: 'Stale' }),
    ).rejects.toBeInstanceOf(StaleWriteError)

    const updated = await updateStorage(deps, SECRET, created.id, created.updatedAt, {
      name: 'Renamed S3',
      credentials: { accessKeyId: 'AKIA_NEW' },
    })
    expect(updated?.name).toBe('Renamed S3')

    const healthOnline = await checkStorageHealth(deps, SECRET, created.id)
    expect(healthOnline?.status).toBe('online')
    expect(probe).toHaveBeenCalledOnce()

    probe.mockRejectedValueOnce(new Error('Bucket denied'))
    const healthOffline = await checkStorageHealth(deps, SECRET, created.id)
    expect(healthOffline?.status).toBe('offline')
    expect(healthOffline?.message).toBe('Bucket denied')

    const listed = await listStorages(deps, { page: 1, pageSize: 20 })
    expect(listed.total).toBe(1)

    expect(await deleteStorage(deps, created.id)).toBe(true)
    expect(await getStorage(deps, created.id)).toBeNull()
  })

  it('supports zpan, google_drive, and onedrive defaults, encrypted credentials, and merge-patch updates', async () => {
    const { deps, store, probe } = createInMemoryDeps()

    const zpan = await createStorage(deps, SECRET, {
      name: 'My ZPan',
      kind: 'zpan',
      endpoint: 'https://drive.zpan.space/',
      prefix: '/downloads/',
      credentials: { apiKey: 'zpan-key-1' },
    })
    expect(zpan.endpoint).toBe('https://drive.zpan.space')
    expect(zpan.bucket).toBe('default')
    expect(JSON.stringify(zpan)).not.toContain('zpan-key-1')
    expect(store.get(zpan.id)?.credentialsEncrypted).toMatch(/^v1\./)

    const gdrive = await createStorage(deps, SECRET, {
      name: 'My GDrive',
      kind: 'google_drive',
      credentials: {
        clientId: 'gd-cid',
        clientSecret: 'gd-csec',
        refreshToken: 'gd-rtok',
      },
    })
    expect(gdrive.endpoint).toBe('https://www.googleapis.com')
    expect(gdrive.bucket).toBe('root')
    expect(JSON.stringify(gdrive)).not.toContain('gd-rtok')

    const onedrive = await createStorage(deps, SECRET, {
      name: 'My OneDrive',
      kind: 'onedrive',
      credentials: {
        clientId: 'od-cid',
        refreshToken: 'od-rtok',
        tenantId: 'consumers',
      },
    })
    expect(onedrive.endpoint).toBe('https://graph.microsoft.com')
    expect(onedrive.bucket).toBe('me/drive')
    expect(JSON.stringify(onedrive)).not.toContain('od-rtok')

    const updatedOd = await updateStorage(deps, SECRET, onedrive.id, onedrive.updatedAt, {
      name: 'Work OneDrive',
      credentials: { tenantId: '', clientSecret: 'od-csec' },
    })
    expect(updatedOd?.name).toBe('Work OneDrive')

    await checkStorageHealth(deps, SECRET, zpan.id)
    await checkStorageHealth(deps, SECRET, gdrive.id)
    await checkStorageHealth(deps, SECRET, onedrive.id)
    expect(probe).toHaveBeenCalledTimes(3)
  })

  it('gives every user the enabled storages as choices without connection details', async () => {
    const { deps } = createInMemoryDeps()
    const shared = await createStorage(deps, SECRET, {
      name: 'Shared ZPan',
      kind: 'zpan',
      endpoint: 'https://drive.zpan.space',
      isDefault: true,
      credentials: { apiKey: 'zpan-key' },
    })
    const disabled = await createStorage(deps, SECRET, {
      name: 'Disabled ZPan',
      kind: 'zpan',
      endpoint: 'https://drive.zpan.space',
      isEnabled: false,
      credentials: { apiKey: 'zpan-key' },
    })
    const choice = {
      id: shared.id,
      name: 'Shared ZPan',
      kind: 'zpan',
      isDefault: true,
      isEnabled: true,
      healthStatus: 'unknown',
    }

    await expect(listStorageChoices(deps)).resolves.toEqual([choice])
    await expect(getStorageChoice(deps, shared.id)).resolves.toEqual(choice)
    await expect(getStorageChoice(deps, disabled.id)).resolves.toBeNull()
  })
})
