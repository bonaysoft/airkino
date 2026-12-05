import { describe, expect, it } from 'vitest'
import { holdMetadataCooldown, metadataCooldownUntil, noteMetadataBusy } from './metadata-cooldown'
import type { InstanceSettingsRepo } from './ports'
import { MetadataBusyError } from './resource-errors'

function settings(): { instanceSettingsRepo: InstanceSettingsRepo } {
  const values = new Map<string, string>()
  return {
    instanceSettingsRepo: {
      getMany: async (keys) =>
        Object.fromEntries(keys.flatMap((key) => (values.has(key) ? [[key, values.get(key) as string]] : []))),
      async getOrInsert(key, value) {
        if (!values.has(key)) values.set(key, value)
        return values.get(key) as string
      },
      async set(key, value) {
        values.set(key, value)
      },
      async extendMetadataCooldown(until) {
        if (until > Number(values.get('metadata_busy_until') ?? 0)) values.set('metadata_busy_until', String(until))
      },
      async delete(keys) {
        for (const key of keys) values.delete(key)
      },
    },
  }
}

describe("AirMeta's shared cooldown [spec: admin/background-yields-when-busy]", () => {
  it('holds until Retry-After has passed, is never shortened, and ends by itself', async () => {
    const deps = settings()
    const now = 1_000_000
    expect(await metadataCooldownUntil(deps, now)).toBeNull()
    await holdMetadataCooldown(deps, 120, now)
    await holdMetadataCooldown(deps, 30, now + 1_000)
    expect(await metadataCooldownUntil(deps, now + 60_000)).toBe(now + 120_000)
    expect(await metadataCooldownUntil(deps, now + 120_000)).toBeNull()
  })

  it('keeps the longer of two concurrent updates', async () => {
    const deps = settings()
    const now = 1_000_000
    await Promise.all([holdMetadataCooldown(deps, 120, now), holdMetadataCooldown(deps, 30, now)])
    expect(await metadataCooldownUntil(deps, now)).toBe(now + 120_000)
  })

  it('is held only by the busy error', async () => {
    const deps = settings()
    expect(await noteMetadataBusy(deps, new Error('other'), 0)).toBe(false)
    expect(await metadataCooldownUntil(deps, 0)).toBeNull()
    expect(await noteMetadataBusy(deps, new MetadataBusyError(60), 0)).toBe(true)
    expect(await metadataCooldownUntil(deps, 0)).toBe(60_000)
  })
})
