import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import { quotaRefusal } from './request-status'

const t = (key: string, options?: Record<string, unknown>) =>
  key === 'requestQuotaRetryFormat' ? 'MMM D, HH:mm' : `${key}${options ? JSON.stringify(options) : ''}`

function refusal(problem: Record<string, unknown>) {
  return new ApiError('quota', 429, undefined, {
    type: 'https://airkino.test/problems/request-quota-exceeded',
    ...problem,
  })
}

describe('quotaRefusal', () => {
  it('words a used-up weekly quota with when another request fits [spec: users/weekly-quota]', () => {
    expect(quotaRefusal(refusal({ kind: 'movie', limit: 3, retryAt: '2026-12-05T08:30:00Z' }), t, 'en')).toMatch(
      /^requestQuotaUsed\{"what":"requestQuotaKind_movie","limit":3,"unit":"requestQuotaUnit_movie","date":"Dec 5, \d\d:30"\}$/,
    )
    expect(quotaRefusal(refusal({ kind: 'book', limit: 0, retryAt: null }), t, 'zh-CN')).toBe(
      'requestQuotaNone{"what":"requestQuotaKind_book"}',
    )
  })

  it('leaves other failures alone', () => {
    expect(quotaRefusal(new ApiError('open', 409), t, 'en')).toBeNull()
    expect(quotaRefusal(new Error('boom'), t, 'en')).toBeNull()
  })
})
