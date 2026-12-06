import { describe, expect, it, vi } from 'vitest'
import { forgetMember } from './members'

describe('forgetMember', () => {
  it('deletes a removed member’s rows, safely twice', async () => {
    const deleteMember = vi.fn(async () => undefined)
    const deps = { memberRowsRepo: { keptItems: vi.fn(), deleteMember } }
    await forgetMember(deps, { userId: 'member-1' })
    await forgetMember(deps, { userId: 'member-1' })
    expect(deleteMember.mock.calls).toEqual([['member-1'], ['member-1']])
  })
})
