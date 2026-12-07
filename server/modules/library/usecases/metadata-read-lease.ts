import type { Leases } from '@server/modules/platform'

export async function claimMetadataRead(
  leases: Leases | undefined,
  key: string,
): Promise<(() => Promise<void>) | null> {
  if (!leases) return async () => {}
  const now = Date.now()
  const owner = crypto.randomUUID()
  if (!(await leases.acquire(key, owner, now, now + 120_000))) return null
  return () => leases.release(key, owner, Date.now())
}
