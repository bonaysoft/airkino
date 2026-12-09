import { ResourceNotFoundError } from '@server/kernel/errors'
import { type MemberRecord, MemberSelfChangeError, purgeRemovedMembers } from '@server/modules/identity'
import { createMemoryUserSettings } from '@server/modules/identity/testing'
import { removeMember } from '@server/modules/identity/usecases/members'
import { proSiteSettings } from '@server/test-support/site-settings'
import { NO_WEEKLY_QUOTAS } from '@shared/types/requests'
import { describe, expect, it, vi } from 'vitest'
import type { Deps } from './deps'
import { getMember, listMembers, updateMember } from './members'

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
    invitation: null,
  }
}

async function createDeps() {
  const members = new Map([
    ['admin', member('admin', 'admin')],
    ['mama', member('mama')],
  ])
  const userSettings = createMemoryUserSettings()
  await userSettings.set(
    'mama',
    'request_policy',
    { autoApprove: true, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 3 } },
    now,
  )
  await userSettings.set(
    'admin',
    'request_policy',
    { autoApprove: false, weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 1 } },
    now,
  )
  const membersRepo = {
    list: vi.fn(async () => [...members.values()]),
    get: vi.fn(async (id: string) => members.get(id) ?? null),
    setRole: vi.fn(async (id: string, role: 'admin' | 'user') => {
      const found = members.get(id)
      if (found) found.role = role
      return Boolean(found)
    }),
    remove: vi.fn(async (id: string) => members.delete(id)),
    purgeRemoved: vi.fn(async () => ['gone-1', 'gone-2']),
    listDevices: vi.fn(async () => [{ kind: 'app' as const, client: 'Infuse', device: 'iPad', lastSeenAt: now - DAY }]),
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
    countPlayedSince: vi.fn(async () => 14),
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
  const events = { publish: vi.fn(async () => {}) }
  const deps = {
    membersRepo,
    userSettings,
    requestsRepo,
    playStateRepo,
    events,
    siteSettings: proSiteSettings(),
  } as unknown as Deps
  return { deps, membersRepo, userSettings, requestsRepo, events }
}

describe('members', () => {
  it('lists members with their policy, the poster of what they watch and their requests this month [spec: users/list]', async () => {
    const { deps, requestsRepo } = await createDeps()
    const members = await listMembers(deps, now)
    expect(requestsRepo.countMadeSinceByUser).toHaveBeenCalledWith(Date.UTC(2026, 11, 1))
    expect(members).toEqual([
      expect.objectContaining({
        id: 'admin',
        autoApprove: true,
        weeklyQuotas: NO_WEEKLY_QUOTAS,
        monthRequests: 0,
        invitation: null,
      }),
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

  it('shows the invitation a member has not used yet, and none for a member who joined', async () => {
    const { deps, membersRepo } = await createDeps()
    const mama = (await vi.mocked(membersRepo.list)()).find((member) => member.id === 'mama') as MemberRecord
    mama.invitation = { id: 'inv-1', userId: 'mama', expiresAt: now + 7 * DAY, createdAt: now }

    const listed = await listMembers(deps, now)
    expect(listed.find((member) => member.id === 'mama')?.invitation).toEqual({
      id: 'inv-1',
      expiresAt: new Date(now + 7 * DAY).toISOString(),
    })
    expect(listed.find((member) => member.id === 'admin')?.invitation).toBeNull()
    await expect(getMember(deps, 'mama', now)).resolves.toMatchObject({
      invitation: { id: 'inv-1', expiresAt: new Date(now + 7 * DAY).toISOString() },
    })
  })

  it('details a member with this month, recent requests and devices', async () => {
    const { deps } = await createDeps()
    await expect(getMember(deps, 'mama', now)).resolves.toMatchObject({
      monthRequests: 1,
      monthWatched: 14,
      recentRequests: [{ id: 'r1', mediaKey: 'tmdb:movie:1', title: 'Dune', imageUrl: null }],
      devices: [{ kind: 'app', client: 'Infuse', device: 'iPad', lastSeenAt: new Date(now - DAY).toISOString() }],
    })
    await expect(getMember(deps, 'nobody', now)).rejects.toBeInstanceOf(ResourceNotFoundError)
  })

  it('changes approval and quotas, keeping the quotas not named [spec: users/auto-approve]', async () => {
    const { deps, userSettings } = await createDeps()
    await updateMember(deps, 'admin', 'mama', { autoApprove: false, weeklyQuotas: { music: 2 } }, now)
    expect(await userSettings.get('mama', 'request_policy')).toEqual({
      autoApprove: false,
      weeklyQuotas: { ...NO_WEEKLY_QUOTAS, movie: 3, music: 2 },
    })
    await expect(updateMember(deps, 'admin', 'nobody', { autoApprove: true }, now)).rejects.toBeInstanceOf(
      ResourceNotFoundError,
    )
  })

  it('changes a role, but never the actor’s own [spec: users/role]', async () => {
    const { deps, membersRepo } = await createDeps()
    await expect(updateMember(deps, 'admin', 'mama', { role: 'admin' }, now)).resolves.toMatchObject({
      role: 'admin',
      autoApprove: true,
      weeklyQuotas: NO_WEEKLY_QUOTAS,
    })
    await expect(updateMember(deps, 'admin', 'admin', { role: 'user' }, now)).rejects.toBeInstanceOf(
      MemberSelfChangeError,
    )
    await updateMember(deps, 'admin', 'admin', { role: 'admin' }, now)
    expect(membersRepo.setRole).toHaveBeenCalledTimes(1)
  })

  it('removes a member but not oneself or an administrator, and purges after 30 days [spec: users/remove]', async () => {
    const { deps, membersRepo, events } = await createDeps()
    await expect(removeMember(deps, 'admin', 'admin', now)).rejects.toBeInstanceOf(MemberSelfChangeError)
    await updateMember(deps, 'admin', 'mama', { role: 'admin' }, now)
    await expect(removeMember(deps, 'other-admin', 'mama', now)).rejects.toBeInstanceOf(MemberSelfChangeError)
    await updateMember(deps, 'admin', 'mama', { role: 'user' }, now)
    await removeMember(deps, 'admin', 'mama', now)
    expect(membersRepo.remove).toHaveBeenCalledWith('mama', now)
    expect(events.publish.mock.calls).toEqual([[{ name: 'member.removed', payload: { userId: 'mama' } }]])
    await expect(removeMember(deps, 'admin', 'mama', now)).rejects.toBeInstanceOf(ResourceNotFoundError)

    events.publish.mockClear()
    await expect(purgeRemovedMembers(deps, now)).resolves.toBe(2)
    expect(membersRepo.purgeRemoved).toHaveBeenCalledWith(now - 30 * DAY)
    expect(events.publish.mock.calls).toEqual([
      [{ name: 'member.purged', payload: { userId: 'gone-1' } }],
      [{ name: 'member.purged', payload: { userId: 'gone-2' } }],
    ])
  })
})
