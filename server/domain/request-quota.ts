/** A weekly quota counts the requests of the last seven days, so one frees up a week after it was made. */
export const QUOTA_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** Removed members' data is kept this long, then deleted. */
export const REMOVED_MEMBER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type QuotaVerdict = { allowed: true } | { allowed: false; limit: number; retryAt: number | null }

/**
 * Whether one more request fits a weekly quota, given when the counted requests were made.
 * A refusal says when the next request fits: once enough of the counted ones are a week old.
 */
export function quotaVerdict(limit: number | null, createdAts: readonly number[], now: number): QuotaVerdict {
  if (limit === null) return { allowed: true }
  const counted = createdAts.filter((at) => at > now - QUOTA_WINDOW_MS).sort((a, b) => a - b)
  if (counted.length < limit) return { allowed: true }
  const freeing = counted[counted.length - limit]
  return { allowed: false, limit, retryAt: freeing === undefined ? null : freeing + QUOTA_WINDOW_MS }
}

/** The first moment of the UTC calendar month that contains `now`. */
export function monthStart(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
}
