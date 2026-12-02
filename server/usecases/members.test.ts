import { NO_WEEKLY_QUOTAS } from '@shared/types'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import {
  getMember,
  listMembers,
  MemberSelfChangeError,
  purgeRemovedMembers,
  removeMember,
  updateMember,
} from './members'
import type { MemberRecord, RequestPolicy } from './ports'
import { ResourceNotFoundError, ResourceUnavailableError } from './resource-errors'

/** Pro, as the last license sync left it: these tests exercise what Community limits (ADR 0010). */
const PRO_LICENCE = {
  instanceRegistrationsRepo: { get: async () => ({ license: { status: 'active', entitlements: ['pro'] } }) },
}

const now = Date.UTC(2026, 11, 15, 12)
const DAY = 24 * 60 * 60 * 1000

function member(id: string, role: 'admin' | 'user' = 'user'): MemberRecord {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    role,
    mustChangePassword: false,
    createdAt: now - 30 * DAY,
    lastActiveAt: id === 'mama' ? now - DAY : null,
  }
}

function createDeps() {
  const members = new Map([
    ['admin', member('admin', 'admin')],
    ['mama', member('mama')],
  ])
  const policies = new Map<string, RequestPolicy>([
    ['mama', { autoApprove: true, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 3 } }],
    // A former member's leftover policy is ignored for an administrator.
    ['admin', { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 1 } }],
  ])
  const membersRepo = {
    list: vi.fn(async () => [...members.values()]),
    get: vi.fn(async (id: string) => members.get(id) ?? null),
    setRole: vi.fn(async (id: string, role: 'admin' | 'user') => {
      const found = members.get(id)
      if (found) found.role = role
      return Boolean(found)
    }),
    remove: vi.fn(async (id: string) => members.delete(id)),
    purgeRemoved: vi.fn(async () => 2),
    listDevices: vi.fn(async () => [{ kind: 'app' as const, client: 'Infuse', device: 'iPad', lastSeenAt: now - DAY }]),
    countPlayedSince: vi.fn(async () => 14),
  }
  const requestPoliciesRepo = {
    list: vi.fn(async () => policies),
    get: vi.fn(async (id: string) => policies.get(id) ?? { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS } }),
    update: vi.fn(async (id: string, patch: Partial<RequestPolicy>) => {
      const next = { ...(policies.get(id) ?? { autoApprove: false, weeklyQuotas: NO_WEEKLY_QUOTAS }), ...patch }
      policies.set(id, next)
      return next
    }),
  }
  const requestsRepo = {
    countMadeSinceByUser: vi.fn(async () => new Map([['mama', 6]])),
    listMadeSince: vi.fn(async () => [{ mediaKey: 'tmdb:movie:1', createdAt: now - DAY }]),
    list: vi.fn(async () => ({
      items: [{ id: 'r1', mediaKey: 'tmdb:movie:1', display: { title: 'Dune', year: '2021', imageUrl: null } }],
      total: 1,
    })),
  }
  const playStateRepo = {
    listInProgress: vi.fn(async (userId: string) =>
      userId === 'mama'
        ? [
            {
              kind: 'episode',
              tmdbId: 126308,
              seasonNumber: 2,
              episodeNumber: 3,
              title: 'Shōgun',
              episodeTitle: 'Ep',
              backdropPath: '/backdrop.jpg',
              posterPath: '/poster.jpg',
              stillPath: null,
              positionTicks: 1,
              isPlayed: false,
              runtimeTicks: 10,
              lastPlayedAt: new Date(now).toISOString(),
            },
          ]
        : [],
    ),
  }
  const deps = { membersRepo, requestPoliciesRepo, requestsRepo, playStateRepo, ...PRO_LICENCE } as unknown as Deps
  return { deps, membersRepo, requestPoliciesRepo, requestsRepo, policies }
}

describe('members', () => {
  it('lists members with their policy, the poster of what they watch and their requests this month [spec: users/list]', async () => {
    const { deps, requestsRepo } = createDeps()
    const members = await listMembers(deps, now)
    expect(requestsRepo.countMadeSinceByUser).toHaveBeenCalledWith(Date.UTC(2026, 11, 1))
    expect(members).toEqual([
      expect.objectContaining({ id: 'admin', autoApprove: true, weeklyQuotas: NO_WEEKLY_QUOTAS, monthRequests: 0 }),
      expect.objectContaining({
        id: 'mama',
        autoApprove: true,
        weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 3 },
        monthRequests: 6,
        lastActiveAt: new Date(now - DAY).toISOString(),
        watching: {
          kind: 'episode',
          tmdbId: 126308,
          title: 'Shōgun',
          seasonNumber: 2,
          episodeNumber: 3,
          imageUrl: 'https://image.tmdb.org/t/p/w92/poster.jpg',
        },
      }),
    ])
  })

  it('details a member with this month, recent requests and devices', async () => {
    const { deps } = createDeps()
    await expect(getMember(deps, 'mama', now)).resolves.toMatchObject({
      monthRequests: 1,
      monthWatched: 14,
      recentRequests: [{ id: 'r1', mediaKey: 'tmdb:movie:1', title: 'Dune', imageUrl: null }],
      devices: [{ kind: 'app', client: 'Infuse', device: 'iPad', lastSeenAt: new Date(now - DAY).toISOString() }],
    })
    await expect(getMember(deps, 'nobody', now)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('changes approval and quotas, keeping the quotas not named [spec: users/auto-approve]', async () => {
    const { deps, requestPoliciesRepo } = createDeps()
    await updateMember(deps, 'admin', 'mama', { autoApprove: false, weeklyQuotas: { music: 2 } }, now)
    expect(requestPoliciesRepo.update).toHaveBeenCalledWith(
      'mama',
      { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 3, music: 2 } },
      now,
    )
    await expect(updateMember(deps, 'admin', 'nobody', { autoApprove: true }, now)).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
  })

  it('changes a role, but never the actor’s own [spec: users/role]', async () => {
    const { deps, membersRepo } = createDeps()
    await expect(updateMember(deps, 'admin', 'mama', { role: 'admin' }, now)).resolves.toMatchObject({
      role: 'admin',
      autoApprove: true,
      weeklyQuotas: NO_WEEKLY_QUOTAS,
    })
    await expect(updateMember(deps, 'admin', 'admin', { role: 'user' }, now)).rejects.toBeInstanceOf(
      MemberSelfChangeError,
    )
    // Sending the current role changes nothing.
    await updateMember(deps, 'admin', 'admin', { role: 'admin' }, now)
    expect(membersRepo.setRole).toHaveBeenCalledTimes(1)
  })

  it('removes a member but not oneself or an administrator, and purges after 30 days [spec: users/remove]', async () => {
    const { deps, membersRepo } = createDeps()
    await expect(removeMember(deps, 'admin', 'admin', now)).rejects.toBeInstanceOf(MemberSelfChangeError)
    await updateMember(deps, 'admin', 'mama', { role: 'admin' }, now)
    await expect(removeMember(deps, 'other-admin', 'mama', now)).rejects.toBeInstanceOf(MemberSelfChangeError)
    await updateMember(deps, 'admin', 'mama', { role: 'user' }, now)
    await removeMember(deps, 'admin', 'mama', now)
    expect(membersRepo.remove).toHaveBeenCalledWith('mama', now)
    await expect(removeMember(deps, 'admin', 'mama', now)).rejects.toBeInstanceOf(ResourceNotFoundError)

    await expect(purgeRemovedMembers(deps, now)).resolves.toBe(2)
    expect(membersRepo.purgeRemoved).toHaveBeenCalledWith(now - 30 * DAY)
  })

  it('needs its repositories', async () => {
    const { deps } = createDeps()
    const bare = { ...deps, membersRepo: undefined } as Deps
    await expect(listMembers(bare, now)).rejects.toBeInstanceOf(ResourceUnavailableError)
    await expect(purgeRemovedMembers(bare, now)).resolves.toBe(0)
    const noPolicies = { ...deps, requestPoliciesRepo: undefined } as Deps
    await expect(updateMember(noPolicies, 'admin', 'mama', { autoApprove: true }, now)).rejects.toBeInstanceOf(
      ResourceUnavailableError,
    )
    await expect(listMembers(noPolicies, now)).resolves.toHaveLength(2)
  })
})
