import { ResourceNotFoundError } from '@server/kernel/errors'
import { describe, expect, it, vi } from 'vitest'
import type { MemberRecord, MembersRepo } from '../ports'
import {
  MemberSelfChangeError,
  memberPurged,
  memberRemoved,
  purgeRemovedMembers,
  REMOVED_MEMBER_RETENTION_MS,
  removeMember,
} from './members'

const NOW = Date.parse('2026-12-07T10:00:00Z')

function setup() {
  const members = new Map<string, MemberRecord>([
    [
      'admin',
      {
        id: 'admin',
        name: 'Admin',
        email: 'admin@app.test',
        role: 'admin',
        mustChangePassword: false,
        createdAt: 0,
        lastActiveAt: null,
        invitation: null,
      },
    ],
    [
      'carol',
      {
        id: 'carol',
        name: 'Carol',
        email: 'carol@app.test',
        role: 'user',
        mustChangePassword: false,
        createdAt: 1,
        lastActiveAt: null,
        invitation: null,
      },
    ],
  ])
  const membersRepo: MembersRepo = {
    list: vi.fn(async () => [...members.values()]),
    get: vi.fn(async (id) => members.get(id) ?? null),
    findByEmail: vi.fn(async (email) => [...members.values()].find((member) => member.email === email) ?? null),
    setRole: vi.fn(async () => true),
    remove: vi.fn(async (id) => members.delete(id)),
    purgeRemoved: vi.fn(async () => ['gone-1', 'gone-2']),
    listDevices: vi.fn(async () => []),
  }
  const events = { publish: vi.fn(async () => undefined) }
  return { deps: { membersRepo, events }, membersRepo, events }
}

describe('member removal and purge events', () => {
  it('publishes member.removed when removing a member, and not when removal did not apply', async () => {
    const { deps, membersRepo, events } = setup()
    await expect(removeMember(deps, 'admin', 'missing', NOW)).rejects.toBeInstanceOf(ResourceNotFoundError)
    await expect(removeMember(deps, 'admin', 'admin', NOW)).rejects.toBeInstanceOf(MemberSelfChangeError)
    await expect(removeMember(deps, 'other-admin', 'admin', NOW)).rejects.toBeInstanceOf(MemberSelfChangeError)
    expect(events.publish).not.toHaveBeenCalled()

    vi.mocked(membersRepo.remove).mockResolvedValueOnce(false)
    await removeMember(deps, 'admin', 'carol', NOW)
    expect(events.publish).not.toHaveBeenCalled()

    await removeMember(deps, 'admin', 'carol', NOW)
    expect(membersRepo.remove).toHaveBeenLastCalledWith('carol', NOW)
    expect(events.publish.mock.calls).toEqual([[memberRemoved({ userId: 'carol' })]])
  })

  it('publishes member.purged for each member purged after retention', async () => {
    const { deps, membersRepo, events } = setup()
    await expect(purgeRemovedMembers(deps, NOW)).resolves.toBe(2)
    expect(membersRepo.purgeRemoved).toHaveBeenCalledWith(NOW - REMOVED_MEMBER_RETENTION_MS)
    expect(events.publish.mock.calls).toEqual([
      [memberPurged({ userId: 'gone-1' })],
      [memberPurged({ userId: 'gone-2' })],
    ])
  })
})
