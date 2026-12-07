export const QUOTA_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

export type QuotaVerdict = { allowed: true } | { allowed: false; limit: number; retryAt: number | null }

export function quotaVerdict(limit: number | null, createdAts: readonly number[], now: number): QuotaVerdict {
  if (limit === null) return { allowed: true }
  const counted = createdAts.filter((at) => at > now - QUOTA_WINDOW_MS).sort((a, b) => a - b)
  if (counted.length < limit) return { allowed: true }
  const freeing = counted[counted.length - limit]
  return { allowed: false, limit, retryAt: freeing === undefined ? null : freeing + QUOTA_WINDOW_MS }
}

export function monthStart(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
}
