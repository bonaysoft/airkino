import type { Env } from '@server/env'
import type { StorageRecord } from '@server/modules/storage'
import { describe, expect, it } from 'vitest'
import { pickTargetStorage } from './storage-routing'

function makeStorage(id: string, isDefault = false, isEnabled = true): StorageRecord {
  return {
    id,
    name: id,
    kind: 's3',
    endpoint: 'https://s3.example.test',
    bucket: 'media',
    region: 'auto',
    prefix: null,
    capacityBytes: null,
    credentialsEncrypted: 'sealed',
    options: { forcePathStyle: true },
    isDefault,
    isEnabled,
    healthStatus: 'online',
    healthMessage: null,
    healthCheckedAt: null,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
  }
}

function makeDeps(records: StorageRecord[]) {
  const byId = new Map(records.map((record) => [record.id, record]))
  return {
    storagesRepo: {
      getEnabled: async (id: string) => {
        const found = byId.get(id)
        return found?.isEnabled ? found : null
      },
      getDefault: async () => records.find((record) => record.isDefault && record.isEnabled) ?? null,
    },
  } as unknown as Parameters<typeof pickTargetStorage>[0]
}

function makeEnv(storageRouting: Env['settings']['storageRouting'] = {}): Env {
  return { settings: { storageRouting } } as unknown as Env
}

describe('pickTargetStorage', () => {
  const defaultStorage = makeStorage('storage-default', true, true)
  const musicStorage = makeStorage('storage-music', false, true)
  const disabledStorage = makeStorage('storage-disabled', false, false)
  const deps = makeDeps([defaultStorage, musicStorage, disabledStorage])

  it('prefers explicit storageId over routing and default', async () => {
    const picked = await pickTargetStorage(deps, makeEnv({ movie: defaultStorage.id }), 'movie', musicStorage.id)
    expect(picked?.id).toBe(musicStorage.id)
  })

  it('routes to the storage configured for the media kind', async () => {
    const picked = await pickTargetStorage(deps, makeEnv({ music: musicStorage.id }), 'music')
    expect(picked?.id).toBe(musicStorage.id)
  })

  it('falls back to the default storage when kind is unrouted or target is disabled', async () => {
    expect((await pickTargetStorage(deps, makeEnv({ music: musicStorage.id }), 'movie'))?.id).toBe(defaultStorage.id)
    expect((await pickTargetStorage(deps, makeEnv({ ebook: disabledStorage.id }), 'ebook'))?.id).toBe(defaultStorage.id)
    expect((await pickTargetStorage(deps, makeEnv({ audiobook: 'missing-id' }), 'audiobook'))?.id).toBe(
      defaultStorage.id,
    )
  })
})
