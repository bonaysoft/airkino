import { describe, expect, it } from 'vitest'
import { monthStart, QUOTA_WINDOW_MS, quotaVerdict } from './request-quota'

const now = Date.UTC(2026, 11, 2, 12)
const hour = 60 * 60 * 1000

describe('quotaVerdict', () => {
  it('allows anything without a quota', () => {
    expect(quotaVerdict(null, [now, now, now], now)).toEqual({ allowed: true })
  })

  it('counts only the last seven days', () => {
    const old = now - QUOTA_WINDOW_MS - hour
    expect(quotaVerdict(2, [old, old, now - hour], now)).toEqual({ allowed: true })
  })

  it('refuses at the quota and says when the next request fits', () => {
    const made = [now - 3 * hour, now - 5 * hour, now - hour]
    expect(quotaVerdict(2, made, now)).toEqual({
      allowed: false,
      limit: 2,
      retryAt: now - 3 * hour + QUOTA_WINDOW_MS,
    })
    expect(quotaVerdict(3, made, now)).toEqual({ allowed: false, limit: 3, retryAt: now - 5 * hour + QUOTA_WINDOW_MS })
  })

  it('never frees a quota of zero', () => {
    expect(quotaVerdict(0, [], now)).toEqual({ allowed: false, limit: 0, retryAt: null })
  })
})

it('monthStart is the first moment of the UTC month', () => {
  expect(monthStart(now)).toBe(Date.UTC(2026, 11, 1))
})
