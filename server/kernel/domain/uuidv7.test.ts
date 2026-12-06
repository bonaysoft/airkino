import { describe, expect, it } from 'vitest'
import { generateUuidV7 } from './uuidv7'

const UUID_V7_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('generateUuidV7', () => {
  it('produces valid RFC 9562 UUIDv7 strings sorted by timestamp', () => {
    const earlier = generateUuidV7(1_700_000_000_000)
    const later = generateUuidV7(1_700_000_001_000)

    expect(earlier).toMatch(UUID_V7_REGEX)
    expect(later).toMatch(UUID_V7_REGEX)
    expect(earlier < later).toBe(true)
  })
})
