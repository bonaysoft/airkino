import { MetadataBusyError } from '@server/kernel/errors'
import { createMemorySiteSettings } from '@server/modules/platform'
import { describe, expect, it, vi } from 'vitest'
import {
  holdMetadataCooldown,
  metadataCooldownGate,
  metadataCooldownUntil,
  noteMetadataBusy,
  whileMetadataIdle,
} from './cooldown'

const settings = () => ({ siteSettings: createMemorySiteSettings() })

describe("AirMeta's shared cooldown [spec: metadata/busy-pauses-background-work]", () => {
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

  it('puts a job back for when the cooldown ends instead of reading AirMeta', async () => {
    const deps = settings()
    let now = 0
    const handler = vi.fn(async () => ({ status: 'succeeded' as const }))
    const run = whileMetadataIdle(
      metadataCooldownGate(deps, () => now),
      handler,
    )
    const job = {} as Parameters<typeof run>[0]

    await holdMetadataCooldown(deps, 60, 0)
    expect(await run(job)).toEqual({ status: 'queued', runAfter: 60_000 })
    expect(handler).not.toHaveBeenCalled()

    now = 60_000
    handler.mockRejectedValueOnce(new MetadataBusyError(30))
    expect(await run(job)).toEqual({ status: 'queued', runAfter: 90_000 })
    now = 90_000
    handler.mockRejectedValueOnce(new Error('broken'))
    await expect(run(job)).rejects.toThrow('broken')
    expect(await run(job)).toEqual({ status: 'succeeded' })
  })
})
