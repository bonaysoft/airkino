import { MetadataBusyError } from '@server/kernel/errors'
import type { SiteSettings } from '@server/modules/platform'

interface CooldownDeps {
  siteSettings: SiteSettings
}

/**
 * Remembers instance-wide that AirMeta is busy for `retryAfterSeconds`, so background work that
 * reads it waits until then. Foreground requests can skip optional enrichment during the cooldown.
 */
export async function holdMetadataCooldown(deps: CooldownDeps, retryAfterSeconds: number, now: number) {
  const until = now + retryAfterSeconds * 1000
  await deps.siteSettings.raise('metadata_busy_until', until, now)
}

/** When AirMeta's cooldown ends (epoch ms), or null when it is not cooling down. */
export async function metadataCooldownUntil(deps: CooldownDeps, now: number): Promise<number | null> {
  const until = await deps.siteSettings.get('metadata_busy_until')
  return until !== null && until > now ? until : null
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
