import { MetadataBusyError } from '@server/kernel/errors'
import type { JobHandler, SiteSettings } from '@server/modules/platform'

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

/**
 * A job handler that reads AirMeta only while it is not cooling down: during the cooldown, and
 * when the handler is told AirMeta is busy, the job goes back in the queue for when it ends.
 */
export function whileMetadataIdle(cooldown: ReturnType<typeof metadataCooldownGate>, handler: JobHandler): JobHandler {
  return async (job) => {
    const until = await cooldown.until()
    if (until !== null) return { status: 'queued', runAfter: until }
    try {
      return await handler(job)
    } catch (error) {
      if (!(await cooldown.note(error))) throw error
      return { status: 'queued', runAfter: (await cooldown.until()) ?? undefined }
    }
  }
}
