import type { DispatchLanesRepo } from './ports'

/** Claims a D1 lane for optional enrichment shared across Worker isolates. */
export async function claimMetadataRead(
  lanes: DispatchLanesRepo | undefined,
  key: string,
): Promise<(() => Promise<void>) | null> {
  if (!lanes) return async () => {}
  const now = Date.now()
  const owner = crypto.randomUUID()
  const lease = await lanes.acquire(key, owner, new Date(now).toISOString(), new Date(now + 120_000).toISOString())
  if (!lease.acquired) return null
  return async () => {
    const released = new Date().toISOString()
    await lanes.release(key, owner, released, released)
  }
}
