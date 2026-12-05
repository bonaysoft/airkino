import type { Deps } from './deps'
import { MetadataBusyError } from './resource-errors'

type CooldownDeps = Pick<Deps, 'instanceSettingsRepo'>

/**
 * Remembers instance-wide that AirMeta is busy for `retryAfterSeconds`, so background work that
 * reads it waits until then. Foreground requests are never held back by it.
 */
export async function holdMetadataCooldown(deps: CooldownDeps, retryAfterSeconds: number, now: number) {
  const until = now + retryAfterSeconds * 1000
  const current = await metadataCooldownUntil(deps, now)
  if (current !== null && current >= until) return
  await deps.instanceSettingsRepo.set('metadata_busy_until', String(until), now)
}

/** When AirMeta's cooldown ends (epoch ms), or null when it is not cooling down. */
export async function metadataCooldownUntil(deps: CooldownDeps, now: number): Promise<number | null> {
  const { metadata_busy_until: stored } = await deps.instanceSettingsRepo.getMany(['metadata_busy_until'])
  const until = Number(stored)
  return Number.isFinite(until) && until > now ? until : null
}

/** Holds the cooldown when `error` is AirMeta saying it is busy; tells whether it was. */
export async function noteMetadataBusy(deps: CooldownDeps, error: unknown, now: number): Promise<boolean> {
  if (!(error instanceof MetadataBusyError)) return false
  await holdMetadataCooldown(deps, error.retryAfterSeconds, now)
  return true
}

/** The cooldown as the background task runner checks it. */
export function metadataCooldownGate(deps: CooldownDeps, now: () => number = Date.now) {
  return {
    until: () => metadataCooldownUntil(deps, now()),
    note: (error: unknown) => noteMetadataBusy(deps, error, now()),
  }
}
