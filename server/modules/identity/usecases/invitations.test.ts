import { createMemorySiteSettings } from '@server/modules/platform'
import type { CloudLicense } from '@shared/settings'
import { NO_WEEKLY_QUOTAS } from '@shared/types/requests'
import { describe, expect, it, vi } from 'vitest'
import { hashSecret } from '../domain/credentials'
import type { Accounts, MemberRecord, MembersRepo, UserInvitationRecord, UserInvitationsRepo } from '../ports'
import { createMemoryUserSettings } from '../testing'
import { acceptInvitation, INVITATION_SECONDS, inviteMember, readInvitation, revokeInvitation } from './invitations'

const NOW = Date.parse('2026-12-09T10:00:00Z')
const ORIGIN = 'https://app.test'
const DAY = 24 * 60 * 60 * 1000
const proLicense: CloudLicense = { id: 'lic_pro', edition: 'pro', status: 'active', entitlements: ['pro'], limits: {} }

function setup(options: { mailer?: boolean; pro?: boolean; members?: MemberRecord[] } = {}) {
  const members = new Map<string, MemberRecord>()
  for (const member of options.members ?? []) members.set(member.id, member)
  const invitations = new Map<
    string,
    UserInvitationRecord & { tokenHash: string; acceptedAt?: number; revokedAt?: number }
  >()
  const sent: Array<{ to: string; subject: string; text: string }> = []
  let created = 0

  const membersRepo: MembersRepo = {
    list: vi.fn(async () => [...members.values()]),
    get: vi.fn(async (id) => members.get(id) ?? null),
    findByEmail: vi.fn(async (email) => [...members.values()].find((member) => member.email === email) ?? null),
    setRole: vi.fn(async () => true),
    remove: vi.fn(async (id) => {
      const found = members.get(id)
      if (!found) return false
      members.delete(id)
      return true
    }),
    purgeRemoved: vi.fn(async () => []),
    listDevices: vi.fn(async () => []),
  }
  const accounts: Accounts = {
    passwordResetByEmail: Boolean(options.mailer),
    handle: vi.fn(),
    getSession: vi.fn(),
    setupRequired: vi.fn(async () => false),
    createFirstAdministrator: vi.fn(async () => null),
    createMember: vi.fn(async (account) => {
      created += 1
      const id = `invited-${created}`
      members.set(id, {
        id,
        name: account.name,
        email: account.email,
        role: 'user',
        mustChangePassword: false,
        createdAt: NOW,
        lastActiveAt: null,
        invitation: null,
      })
      return id
    }),
    signIn: vi.fn(async () => new Headers({ 'set-cookie': 'app.session=1' })),
    replacePassword: vi.fn(async (userId, password) => {
      expect(password).toBe('only-theirs-1')
      const member = members.get(userId)
      if (member) member.mustChangePassword = false
      return true
    }),
  }
  const invitationsRepo: UserInvitationsRepo = {
    create: vi.fn(async (input, now) => {
      invitations.set(input.id, { ...input, createdAt: now })
    }),
    get: vi.fn(async (id) => {
      const found = invitations.get(id)
      return found && !found.acceptedAt && !found.revokedAt ? found : null
    }),
    findLiveForUser: vi.fn(async (userId) => {
      const found = [...invitations.values()].find(
        (invitation) => invitation.userId === userId && !invitation.acceptedAt && !invitation.revokedAt,
      )
      return found ?? null
    }),
    findLiveByTokenHash: vi.fn(async (tokenHash) => {
      const found = [...invitations.values()].find(
        (invitation) => invitation.tokenHash === tokenHash && !invitation.acceptedAt && !invitation.revokedAt,
      )
      return found ?? null
    }),
    accept: vi.fn(async (id, now) => {
      const found = invitations.get(id)
      if (!found) return false
      found.acceptedAt = now
      return true
    }),
    revoke: vi.fn(async (id, now) => {
      const found = invitations.get(id)
      if (!found) return false
      found.revokedAt = now
      return true
    }),
  }
  const siteSettings = createMemorySiteSettings(
    options.pro === false
      ? {}
      : {
          cloud_registration: {
            instanceId: 'ins_1',
            rules: null,
            license: proLicense,
            account: null,
            services: [],
            links: null,
            hostedRefusal: null,
            syncedAt: NOW,
          },
        },
  )
  const deps = {
    accounts,
    membersRepo,
    invitationsRepo,
    userSettings: createMemoryUserSettings(),
    siteSettings,
    mailer: options.mailer
      ? {
          async send(message: { to: string; subject: string; text: string }) {
            sent.push(message)
          },
        }
      : undefined,
  }
  const events = { publish: vi.fn(async () => undefined) }
  const inviter = { id: 'saltbo', name: 'Saltbo' }
  return { deps, events, inviter, sent, members, invitations, membersRepo, invitationsRepo }
}

async function invite(deps: ReturnType<typeof setup>['deps'], inviter: { id: string; name: string }, now = NOW) {
  return inviteMember(deps, inviter, { name: 'Mama', email: ' Mama@Example.Test ' }, ORIGIN, now)
}

function tokenOf(link: string): string {
  return new URL(link).searchParams.get('token') as string
}

describe('inviting a member by email', () => {
  it('creates the member, mails one link, and returns the link and that it was mailed', async () => {
    const { deps, inviter, sent, members, invitations } = setup({ mailer: true })

    const created = await inviteMember(deps, inviter, { name: '  Mama  ', email: ' Mama@Example.Test ' }, ORIGIN, NOW)

    expect(created).toMatchObject({ email: 'mama@example.test', mailed: true })
    expect(created.expiresAt).toBe(new Date(NOW + INVITATION_SECONDS * 1000).toISOString())
    expect([...members.values()]).toEqual([
      expect.objectContaining({ name: 'Mama', email: 'mama@example.test', mustChangePassword: false }),
    ])
    expect(created.link).toBe(`${ORIGIN}/join?token=${tokenOf(created.link)}`)
    expect(sent).toEqual([
      {
        to: 'mama@example.test',
        subject: '邀请你加入 Airtrove / You are invited to Airtrove',
        text: [
          `Saltbo 邀请你加入 Airtrove，一个私人的影音书库。打开下面的链接设置你自己的密码，链接 7 天内有效：`,
          created.link,
          '如果这封邮件不是给你的，忽略即可。',
          '',
          'Saltbo invited you to Airtrove, a private media library. Open the link below to choose your own password. It works for seven days:',
          created.link,
          'If this was not meant for you, ignore this email.',
        ].join('\n'),
      },
    ])

    const [stored] = [...invitations.values()]
    expect(stored?.tokenHash).toBe(await hashSecret(tokenOf(created.link)))
    expect(stored?.tokenHash).not.toBe(tokenOf(created.link))
    expect(stored?.expiresAt).toBe(NOW + INVITATION_SECONDS * 1000)
  })

  it('gives the invited person their own request policy, so their requests go through as a new member does', async () => {
    const { deps, inviter, members } = setup()
    await invite(deps, inviter)
    const [member] = [...members.keys()]
    expect(await deps.userSettings.get(member as string, 'request_policy')).toEqual({
      autoApprove: true,
      weeklyQuotas: { ...NO_WEEKLY_QUOTAS },
    })
  })

  it('returns the link without mailing it on an instance that has no mail sender', async () => {
    const { deps, inviter, sent } = setup()
    const created = await invite(deps, inviter)
    expect(created.mailed).toBe(false)
    expect(sent).toHaveLength(0)
    expect(created.link).toContain('/join?token=')
  })

  it('sets the password the invited person chose, spends the link and signs them in', async () => {
    const {
      deps,
      inviter,
      members,
      invitationsRepo,
      deps: { accounts },
    } = setup()
    const created = await invite(deps, inviter)

    const opened = await readInvitation({ ...deps, mailer: undefined }, tokenOf(created.link), NOW + DAY)
    expect(opened).toEqual({
      memberId: created.memberId,
      name: 'Mama',
      email: 'mama@example.test',
      expiresAt: created.expiresAt,
    })

    const headers = await acceptInvitation(deps, tokenOf(created.link), 'only-theirs-1', new Headers(), NOW + DAY)
    expect(headers?.getSetCookie()).toEqual(['app.session=1'])
    expect(accounts.replacePassword).toHaveBeenCalledWith(created.memberId, 'only-theirs-1')
    expect(invitationsRepo.accept).toHaveBeenCalledWith(created.id, NOW + DAY)
    expect(members.get(created.memberId)?.mustChangePassword).toBe(false)
  })
})

describe('an invitation link is good once', () => {
  it('refuses a link after it was used', async () => {
    const { deps, inviter } = setup()
    const created = await invite(deps, inviter)
    await acceptInvitation(deps, tokenOf(created.link), 'only-theirs-1', new Headers(), NOW + DAY)

    await expect(readInvitation(deps, tokenOf(created.link), NOW + DAY)).rejects.toThrow(
      'This invitation has expired or was already used.',
    )
    await expect(
      acceptInvitation(deps, tokenOf(created.link), 'only-theirs-1', new Headers(), NOW + DAY),
    ).rejects.toThrow('This invitation has expired or was already used.')
  })

  it('refuses a link after seven days, and opens it one moment before', async () => {
    const { deps, inviter } = setup()
    const created = await invite(deps, inviter)
    const sevenDays = NOW + INVITATION_SECONDS * 1000

    await expect(readInvitation(deps, tokenOf(created.link), sevenDays - 1)).resolves.toMatchObject({
      email: 'mama@example.test',
    })
    await expect(readInvitation(deps, tokenOf(created.link), sevenDays)).rejects.toThrow(
      'This invitation has expired or was already used.',
    )
  })

  it('refuses the replaced link when the administrator sends the invitation again, keeping one member', async () => {
    const { deps, inviter, members, invitationsRepo } = setup({ members: [] })
    const first = await invite(deps, inviter)
    const second = await invite(deps, inviter, NOW + DAY)

    expect(members.size).toBe(1)
    expect(second.memberId).toBe(first.memberId)
    expect(invitationsRepo.revoke).toHaveBeenCalledWith(first.id, NOW + DAY)
    await expect(readInvitation(deps, tokenOf(first.link), NOW + DAY)).rejects.toThrow(
      'This invitation has expired or was already used.',
    )
    await expect(readInvitation(deps, tokenOf(second.link), NOW + DAY)).resolves.toMatchObject({
      memberId: first.memberId,
    })
  })
})

describe('who may be invited [spec: users/invite-pro]', () => {
  it('refuses to invite on Community, leaving no member, invitation or mail', async () => {
    const { deps, inviter, sent, members, invitations, invitationsRepo } = setup({ mailer: true, pro: false })

    await expect(invite(deps, inviter)).rejects.toMatchObject({
      requirement: { kind: 'feature', feature: 'emailInvites' },
    })

    expect(members.size).toBe(0)
    expect(invitations.size).toBe(0)
    expect(sent).toHaveLength(0)
    expect(invitationsRepo.create).not.toHaveBeenCalled()
    expect(deps.accounts.createMember).not.toHaveBeenCalled()
  })

  it('refuses an address that already belongs to a member who can sign in', async () => {
    const { deps, inviter } = setup({
      members: [
        {
          id: 'mama',
          name: 'Mama',
          email: 'mama@example.test',
          role: 'user',
          mustChangePassword: false,
          createdAt: NOW,
          lastActiveAt: NOW,
          invitation: null,
        },
      ],
    })

    await expect(invite(deps, inviter)).rejects.toThrow('That address already belongs to a member who can sign in.')
    expect(deps.accounts.createMember).not.toHaveBeenCalled()
  })
})

describe('an invitation whose member is gone', () => {
  it('sets no password and says the invitation is no longer usable', async () => {
    const { deps, inviter, members } = setup()
    const created = await invite(deps, inviter)
    members.delete(created.memberId)

    await expect(readInvitation(deps, tokenOf(created.link), NOW)).rejects.toThrow(
      'This invitation has expired or was already used.',
    )
    await expect(acceptInvitation(deps, tokenOf(created.link), 'only-theirs-1', new Headers(), NOW)).rejects.toThrow(
      'This invitation has expired or was already used.',
    )
    expect(deps.accounts.replacePassword).not.toHaveBeenCalled()
  })
})

describe('cancelling an invitation', () => {
  it('removes the member who never joined and the invitation with it', async () => {
    const { deps, events, inviter, members, invitationsRepo } = setup()
    const created = await invite(deps, inviter)

    await revokeInvitation({ ...deps, events }, 'saltbo', created.id, NOW + DAY)

    expect(members.size).toBe(0)
    expect(invitationsRepo.revoke).toHaveBeenCalledWith(created.id, NOW + DAY)
    expect(events.publish).toHaveBeenCalledTimes(1)
  })

  it('refuses an invitation that is no longer waiting', async () => {
    const { deps, events, inviter } = setup()
    const created = await invite(deps, inviter)
    await acceptInvitation(deps, tokenOf(created.link), 'only-theirs-1', new Headers(), NOW + DAY)

    await expect(revokeInvitation({ ...deps, events }, 'saltbo', created.id, NOW + DAY)).rejects.toThrow(
      'That invitation is no longer waiting.',
    )
  })
})
